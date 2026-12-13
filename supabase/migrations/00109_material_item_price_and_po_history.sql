-- Item price is a manually maintained display price; cost_per_unit remains the
-- weighted-average inventory valuation cost.
DO $$
DECLARE
  portal_schema text;
BEGIN
  FOREACH portal_schema IN ARRAY ARRAY['public', 'cooker'] LOOP
    EXECUTE format('ALTER TABLE %I.materials ADD COLUMN IF NOT EXISTS item_price numeric(12,2)', portal_schema);
    EXECUTE format('ALTER TABLE %I.materials ADD COLUMN IF NOT EXISTS item_price_updated_by uuid', portal_schema);
    EXECUTE format('ALTER TABLE %I.materials ADD COLUMN IF NOT EXISTS item_price_updated_at timestamptz', portal_schema);
    EXECUTE format('ALTER TABLE %I.materials ADD CONSTRAINT materials_item_price_nonnegative CHECK (item_price IS NULL OR item_price >= 0)', portal_schema);

    -- Existing permissive policies still permit reads and ordinary updates.
    -- This additional restrictive policy gates inserts, including direct REST calls.
    EXECUTE format($sql$
      CREATE POLICY materials_karthik_insert ON %I.materials
      AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (
        auth.uid() = '495f2f28-9a16-43bf-bc46-15cac6dcdb22'::uuid
        AND EXISTS (
          SELECT 1 FROM %I.profiles p
          WHERE p.auth_id = auth.uid() AND p.role = 'admin' AND p.is_active = true
        )
      )
    $sql$, portal_schema, portal_schema);

    EXECUTE format($sql$
      CREATE FUNCTION %I.guard_material_item_price() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.item_price IS NOT NULL THEN
            IF auth.uid() IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM %I.profiles p
              WHERE p.auth_id = auth.uid() AND p.role = 'admin' AND p.is_active = true
            ) THEN
              RAISE EXCEPTION 'Only an admin may set item price' USING ERRCODE = '42501';
            END IF;
            NEW.item_price_updated_by := auth.uid();
            NEW.item_price_updated_at := now();
          ELSE
            NEW.item_price_updated_by := NULL;
            NEW.item_price_updated_at := NULL;
          END IF;
          RETURN NEW;
        END IF;
        IF NEW.item_price IS DISTINCT FROM OLD.item_price THEN
          IF auth.uid() IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM %I.profiles p
            WHERE p.auth_id = auth.uid() AND p.role = 'admin' AND p.is_active = true
          ) THEN
            RAISE EXCEPTION 'Only an admin may change item price' USING ERRCODE = '42501';
          END IF;
          NEW.item_price_updated_by := auth.uid();
          NEW.item_price_updated_at := now();
        ELSIF NEW.item_price_updated_by IS DISTINCT FROM OLD.item_price_updated_by
           OR NEW.item_price_updated_at IS DISTINCT FROM OLD.item_price_updated_at THEN
          RAISE EXCEPTION 'Item price audit fields are database-managed' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
      END
      $fn$
    $sql$, portal_schema, portal_schema, portal_schema);
    EXECUTE format('CREATE TRIGGER guard_material_item_price_insert BEFORE INSERT ON %I.materials FOR EACH ROW EXECUTE FUNCTION %I.guard_material_item_price()', portal_schema, portal_schema);
    EXECUTE format('CREATE TRIGGER guard_material_item_price BEFORE UPDATE OF item_price, item_price_updated_by, item_price_updated_at ON %I.materials FOR EACH ROW EXECUTE FUNCTION %I.guard_material_item_price()', portal_schema, portal_schema);

    EXECUTE format($sql$
      CREATE FUNCTION %I.last_po_material_price(p_material_id uuid)
      RETURNS TABLE(unit_price numeric, price_per_kg numeric, order_date date)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
        SELECT i.unit_price, i.price_per_kg, o.order_date
        FROM %I.purchase_order_items i
        JOIN %I.purchase_orders o ON o.id = i.purchase_order_id
        WHERE i.material_id = p_material_id AND o.status <> 'cancelled'
        ORDER BY o.order_date DESC, o.created_at DESC, i.created_at DESC, i.id DESC
        LIMIT 1
      $fn$
    $sql$, portal_schema, portal_schema, portal_schema);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.last_po_material_price(uuid) FROM PUBLIC, anon, authenticated', portal_schema);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.last_po_material_price(uuid) TO service_role', portal_schema);
  END LOOP;
END $$;
