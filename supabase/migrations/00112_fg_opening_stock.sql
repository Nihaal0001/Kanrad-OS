-- Opening quantities live in warehouse_items, like production output. No fake
-- orders/BOM recipes/material movements and no second stock balance table.
BEGIN;
DO $migration$
DECLARE s text; member_fn text; admin_fn text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public', 'cooker'] LOOP
    member_fn := CASE WHEN s = 'public' THEN 'public.is_houseware_member()' ELSE 'cooker.is_member()' END;
    admin_fn := CASE WHEN s = 'public' THEN 'public.is_houseware_admin()' ELSE 'cooker.is_admin()' END;
    EXECUTE format($ddl$
      CREATE TABLE %1$I.fg_opening_requests (
        id uuid PRIMARY KEY,
        payload jsonb NOT NULL,
        created_by uuid NOT NULL REFERENCES %1$I.profiles(id),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE %1$I.fg_opening_requests ENABLE ROW LEVEL SECURITY;
      CREATE POLICY member_gate ON %1$I.fg_opening_requests AS RESTRICTIVE
        FOR ALL TO PUBLIC USING (%2$s) WITH CHECK (%2$s);
      CREATE POLICY admin_read ON %1$I.fg_opening_requests FOR SELECT TO authenticated USING (%3$s);
      REVOKE ALL ON %1$I.fg_opening_requests FROM anon, authenticated;
      GRANT SELECT ON %1$I.fg_opening_requests TO authenticated;
      GRANT ALL ON %1$I.fg_opening_requests TO service_role;
      ALTER TABLE %1$I.warehouse_items
        ADD COLUMN opening_request_id uuid REFERENCES %1$I.fg_opening_requests(id),
        ADD COLUMN opening_brand text,
        ADD COLUMN opening_quantity numeric(12,3),
        ADD COLUMN bom_id uuid REFERENCES %1$I.bom_headers(id);
      CREATE UNIQUE INDEX warehouse_one_opening_per_sku ON %1$I.warehouse_items (upper(sku))
        WHERE opening_request_id IS NOT NULL;
      ALTER TABLE %1$I.warehouse_items ADD CONSTRAINT warehouse_opening_metadata CHECK (
        opening_request_id IS NULL OR (sku IS NOT NULL AND opening_brand IS NOT NULL AND opening_quantity IS NOT NULL AND opening_quantity >= 0 AND order_id IS NULL)
      );
    $ddl$, s, member_fn, admin_fn);

    EXECUTE format($fn$
      CREATE FUNCTION %1$I.record_fg_opening(p_input jsonb) RETURNS integer
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
      DECLARE
        actor uuid; actor_name text; request_id uuid; opening_date date;
        row_data jsonb; previous jsonb; row_id uuid; linked_bom uuid;
        code text; name text; brand_name text; qty numeric; source_text text;
      BEGIN
        IF NOT %2$s THEN RAISE EXCEPTION 'Only an active portal admin can enter opening stock' USING ERRCODE = '42501'; END IF;
        SELECT id, full_name INTO STRICT actor, actor_name FROM %1$I.profiles WHERE auth_id = auth.uid() AND is_active IS DISTINCT FROM false AND role = 'admin';
        IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR jsonb_typeof(p_input->'rows') IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'Invalid opening stock input';
        END IF;
        IF jsonb_array_length(p_input->'rows') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Enter 1 to 200 rows'; END IF;
        request_id := (p_input->>'request_id')::uuid;
        opening_date := (p_input->>'entry_date')::date;
        source_text := btrim(p_input->>'source');
        IF request_id IS NULL OR opening_date IS NULL OR coalesce(length(source_text), 0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Date and source reference are required'; END IF;
        -- Serialize opening batches within this portal, including retries.
        PERFORM pg_advisory_xact_lock(hashtextextended('%1$I.fg_opening', 0));
        LOCK TABLE %1$I.warehouse_items IN SHARE ROW EXCLUSIVE MODE;
        SELECT payload INTO previous FROM %1$I.fg_opening_requests WHERE id = request_id;
        IF FOUND THEN
          IF previous IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'Request already used with different data'; END IF;
          RETURN jsonb_array_length(previous->'rows');
        END IF;
        INSERT INTO %1$I.fg_opening_requests(id, payload, created_by) VALUES(request_id, p_input, actor);
        FOR row_data IN SELECT value FROM jsonb_array_elements(p_input->'rows') LOOP
          code := btrim(row_data->>'sku'); name := btrim(row_data->>'item_name'); brand_name := btrim(row_data->>'brand');
          qty := (row_data->>'quantity')::numeric;
          IF coalesce(length(code), 0) NOT BETWEEN 1 AND 50 OR code !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]*$'
            OR coalesce(length(name), 0) NOT BETWEEN 1 AND 200 OR coalesce(length(brand_name), 0) NOT BETWEEN 1 AND 100
            OR jsonb_typeof(row_data->'quantity') IS DISTINCT FROM 'number' OR qty IS NULL OR qty < 0 OR qty > 999999999 OR qty <> round(qty, 3) THEN
            RAISE EXCEPTION 'Invalid product or quantity';
          END IF;
          -- Do not silently double an already-stocked SKU, even if its current
          -- quantity is zero (it may already have been dispatched).
          IF EXISTS(SELECT 1 FROM %1$I.warehouse_items WHERE upper(sku) = upper(code)) THEN RAISE EXCEPTION 'SKU already has warehouse history: %%', code; END IF;
          IF EXISTS(SELECT 1 FROM %1$I.bom_headers WHERE upper(product_sku) = upper(code) AND
            (lower(btrim(product_name)) <> lower(name) OR (brand IS NOT NULL AND lower(btrim(brand)) <> lower(brand_name)))) THEN
            RAISE EXCEPTION 'SKU conflicts with existing BOM product/brand: %%', code;
          END IF;
          SELECT id, product_sku INTO linked_bom, code FROM %1$I.bom_headers WHERE upper(product_sku) = upper(code) ORDER BY is_active DESC, version DESC LIMIT 1;
          IF NOT FOUND THEN code := btrim(row_data->>'sku'); END IF;
          INSERT INTO %1$I.warehouse_items(item_name, sku, category, quantity, unit, status, entry_date, remarks, created_by, opening_request_id, opening_brand, opening_quantity, bom_id)
            VALUES(name, code, 'Finished Goods', qty, 'pcs', 'in_warehouse', opening_date, 'Opening stock: ' || source_text, actor, request_id, brand_name, qty, linked_bom)
            RETURNING id INTO row_id;
          INSERT INTO %1$I.audit_logs(entity_type, entity_id, entity_label, action, new_values, changed_by, changed_by_name)
            VALUES('fg_opening', row_id, code || ' — ' || name, 'created', jsonb_build_object('quantity', qty, 'sku', code, 'brand', brand_name, 'entry_date', opening_date, 'source', source_text, 'request_id', request_id, 'bom_id', linked_bom), auth.uid(), actor_name);
        END LOOP;
        RETURN jsonb_array_length(p_input->'rows');
      END;
      $body$;
      REVOKE ALL ON FUNCTION %1$I.record_fg_opening(jsonb) FROM PUBLIC, anon;
      GRANT EXECUTE ON FUNCTION %1$I.record_fg_opening(jsonb) TO authenticated;
    $fn$, s, admin_fn);
  END LOOP;
END;
$migration$;
NOTIFY pgrst, 'reload schema';
COMMIT;
