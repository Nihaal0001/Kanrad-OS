-- 00104: material deactivation rules (finding 5), both portals. STAGING ONLY, not production.
--
-- Approved rule:
--   * BLOCKED while an open purchase order line still expects the material (PO draft/sent/partial, not rejected, line not fully received).
--   * BLOCKED while an ACTIVE BOM uses it; the message lists the products whose BOM must be changed first.
--   * Stock on hand is allowed but warned about in the app (material_deactivation_check returns the quantity).
--   * Only admins or roles holding the 'inventory' permission may deactivate / reactivate; a reason is required; who/when/why is stored.
--   * Reactivation restores the material. Rules are enforced by a trigger so no code path can bypass them.

DO $mig$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','cooker'] LOOP
    EXECUTE format('ALTER TABLE %I.materials ADD COLUMN IF NOT EXISTS deactivated_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.materials ADD COLUMN IF NOT EXISTS deactivated_by uuid', s);
    EXECUTE format('ALTER TABLE %I.materials ADD COLUMN IF NOT EXISTS deactivation_reason text', s);

    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.can_manage_materials() RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $b$
        SELECT auth.uid() IS NOT NULL AND EXISTS (
          SELECT 1 FROM %1$I.profiles p
          WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false
            AND (p.role = 'admin' OR EXISTS (
              SELECT 1 FROM %1$I.role_permissions rp WHERE rp.role = p.role AND rp.permission = 'inventory'))
        )
      $b$$f$, s);

    -- what stops (or should warn about) deactivating this material
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.material_deactivation_check(p_material_id uuid) RETURNS jsonb
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $b$
        SELECT jsonb_build_object(
          'open_pos', coalesce((
            SELECT jsonb_agg(DISTINCT po.po_number ORDER BY po.po_number)
            FROM %1$I.purchase_order_items poi
            JOIN %1$I.purchase_orders po ON po.id = poi.purchase_order_id
            WHERE poi.material_id = p_material_id
              AND po.status IN ('draft','sent','partial')
              AND po.approval_status IS DISTINCT FROM 'rejected'
              AND coalesce(poi.receipt_completed, false) = false
              AND coalesce(poi.quantity_received, 0) < poi.quantity_ordered), '[]'::jsonb),
          'active_boms', coalesce((
            SELECT jsonb_agg(DISTINCT coalesce(h.product_name, h.product_sku) ORDER BY coalesce(h.product_name, h.product_sku))
            FROM %1$I.bom_items bi
            JOIN %1$I.bom_headers h ON h.id = bi.bom_id
            WHERE bi.material_id = p_material_id AND h.is_active), '[]'::jsonb),
          'stock_on_hand', (SELECT coalesce(m.current_stock, 0) FROM %1$I.materials m WHERE m.id = p_material_id),
          'stock_value', (SELECT round(coalesce(m.current_stock, 0) * coalesce(m.cost_per_unit, 0), 2) FROM %1$I.materials m WHERE m.id = p_material_id))
        WHERE auth.uid() IS NOT NULL
      $b$$f$, s);

    -- the rule itself, as a trigger: nothing can deactivate a material that is still in use
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.guard_material_deactivation() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE c jsonb;
      BEGIN
        IF OLD.is_active IS NOT DISTINCT FROM true AND NEW.is_active IS NOT DISTINCT FROM false THEN
          c := %1$I.material_deactivation_check_internal(OLD.id);
          IF jsonb_array_length(c->'open_pos') > 0 THEN
            RAISE EXCEPTION 'Used on open purchase order(s): %%. Receive or cancel them first', (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(c->'open_pos') x) USING ERRCODE = 'P0001';
          END IF;
          IF jsonb_array_length(c->'active_boms') > 0 THEN
            RAISE EXCEPTION 'Used in active BOM(s) for: %%. Change those BOMs first', (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(c->'active_boms') x) USING ERRCODE = 'P0001';
          END IF;
        END IF;
        RETURN NEW;
      END
      $b$$f$, s);

    -- the check without the auth.uid() gate, usable only from the trigger (not granted to anyone)
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.material_deactivation_check_internal(p_material_id uuid) RETURNS jsonb
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $b$
        SELECT jsonb_build_object(
          'open_pos', coalesce((
            SELECT jsonb_agg(DISTINCT po.po_number ORDER BY po.po_number)
            FROM %1$I.purchase_order_items poi
            JOIN %1$I.purchase_orders po ON po.id = poi.purchase_order_id
            WHERE poi.material_id = p_material_id
              AND po.status IN ('draft','sent','partial')
              AND po.approval_status IS DISTINCT FROM 'rejected'
              AND coalesce(poi.receipt_completed, false) = false
              AND coalesce(poi.quantity_received, 0) < poi.quantity_ordered), '[]'::jsonb),
          'active_boms', coalesce((
            SELECT jsonb_agg(DISTINCT coalesce(h.product_name, h.product_sku) ORDER BY coalesce(h.product_name, h.product_sku))
            FROM %1$I.bom_items bi
            JOIN %1$I.bom_headers h ON h.id = bi.bom_id
            WHERE bi.material_id = p_material_id AND h.is_active), '[]'::jsonb))
      $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.material_deactivation_check_internal(uuid) FROM PUBLIC, anon, authenticated', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.guard_material_deactivation() FROM PUBLIC, anon, authenticated', s);
    EXECUTE format('DROP TRIGGER IF EXISTS guard_material_deactivation ON %I.materials', s);
    EXECUTE format('CREATE TRIGGER guard_material_deactivation BEFORE UPDATE OF is_active ON %I.materials FOR EACH ROW EXECUTE FUNCTION %I.guard_material_deactivation()', s, s);

    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.deactivate_material(p_material_id uuid, p_reason text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE v_m %1$I.materials%%ROWTYPE; v_reason text := btrim(coalesce(p_reason, ''));
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF NOT %1$I.can_manage_materials() THEN RAISE EXCEPTION 'You do not have permission to deactivate materials' USING ERRCODE = 'P0001'; END IF;
        IF length(v_reason) < 5 THEN RAISE EXCEPTION 'Enter a reason of at least 5 characters' USING ERRCODE = 'P0001'; END IF;
        SELECT * INTO v_m FROM %1$I.materials WHERE id = p_material_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Material not found' USING ERRCODE = 'P0001'; END IF;
        IF v_m.is_active IS DISTINCT FROM true THEN RAISE EXCEPTION 'This material is already inactive' USING ERRCODE = 'P0001'; END IF;
        UPDATE %1$I.materials SET is_active = false, deactivated_at = now(), deactivated_by = auth.uid(), deactivation_reason = v_reason, updated_at = now()
         WHERE id = p_material_id;   -- the guard trigger refuses if open POs / active BOMs use it
        RETURN jsonb_build_object('ok', true, 'sku', v_m.sku, 'name', v_m.name, 'stock_on_hand', coalesce(v_m.current_stock, 0));
      END
      $b$$f$, s);

    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.reactivate_material(p_material_id uuid, p_reason text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE v_m %1$I.materials%%ROWTYPE; v_reason text := btrim(coalesce(p_reason, ''));
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF NOT %1$I.can_manage_materials() THEN RAISE EXCEPTION 'You do not have permission to reactivate materials' USING ERRCODE = 'P0001'; END IF;
        IF length(v_reason) < 5 THEN RAISE EXCEPTION 'Enter a reason of at least 5 characters' USING ERRCODE = 'P0001'; END IF;
        SELECT * INTO v_m FROM %1$I.materials WHERE id = p_material_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Material not found' USING ERRCODE = 'P0001'; END IF;
        IF v_m.is_active IS NOT DISTINCT FROM true THEN RAISE EXCEPTION 'This material is already active' USING ERRCODE = 'P0001'; END IF;
        UPDATE %1$I.materials SET is_active = true, deactivated_at = NULL, deactivated_by = NULL, deactivation_reason = NULL, updated_at = now()
         WHERE id = p_material_id;
        RETURN jsonb_build_object('ok', true, 'sku', v_m.sku, 'name', v_m.name);
      END
      $b$$f$, s);

    FOREACH s IN ARRAY ARRAY[s] LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %I.can_manage_materials() FROM PUBLIC, anon', s);
      EXECUTE format('REVOKE ALL ON FUNCTION %I.material_deactivation_check(uuid) FROM PUBLIC, anon', s);
      EXECUTE format('REVOKE ALL ON FUNCTION %I.deactivate_material(uuid, text) FROM PUBLIC, anon', s);
      EXECUTE format('REVOKE ALL ON FUNCTION %I.reactivate_material(uuid, text) FROM PUBLIC, anon', s);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %I.can_manage_materials() TO authenticated', s);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %I.material_deactivation_check(uuid) TO authenticated', s);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %I.deactivate_material(uuid, text) TO authenticated', s);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %I.reactivate_material(uuid, text) TO authenticated', s);
    END LOOP;
  END LOOP;
END
$mig$;
