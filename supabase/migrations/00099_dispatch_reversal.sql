-- 00099: auditable dispatch reversal (both portals). DRAFT — applied to STAGING only, not production.
--
-- The immutable record of what a dispatch took out of stock is warehouse_dispatches (one row per warehouse
-- stock row consumed: quantity, warehouse_item_id, order_id, bill_no). Reversal works from exactly those rows:
--   * restores each original quantity to the SAME warehouse stock row (same location/sku), never more, never twice
--     (dispatch_reversals.dispatch_id is UNIQUE);
--   * leaves the original dispatch rows untouched (no update);
--   * a dispatched order with NO dispatch rows (status set directly) is reversed without any stock movement;
--   * requires a reason, records actor and time, and needs admin or the 'reverse_dispatch' permission;
--   * is blocked, with the blocker named, when later documents depend on it:
--       - an invoice raised for the dispatch's bill number that is not reversed/cancelled (reverse the invoice first)
--       - a shipment recorded for that stock row and bill number (remove the shipment first)
--       - the warehouse stock row no longer exists
--   * is atomic: reversing an order's dispatches is one transaction, all rows or none.
DO $mig$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','cooker'] LOOP
    EXECUTE format($t$CREATE TABLE IF NOT EXISTS %I.dispatch_reversals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id uuid NOT NULL,
      dispatch_id uuid UNIQUE,
      warehouse_item_id uuid,
      quantity_restored numeric NOT NULL DEFAULT 0 CHECK (quantity_restored >= 0),
      reason text NOT NULL CHECK (length(btrim(reason)) >= 5),
      reversed_by uuid NOT NULL,
      reversed_at timestamptz NOT NULL DEFAULT now()
    )$t$, s);
    EXECUTE format('ALTER TABLE %I.dispatch_reversals ENABLE ROW LEVEL SECURITY', s);
    EXECUTE format('REVOKE ALL ON %I.dispatch_reversals FROM anon, authenticated', s);
    EXECUTE format('GRANT SELECT ON %I.dispatch_reversals TO authenticated', s);
    EXECUTE format('DROP POLICY IF EXISTS dispatch_reversals_read ON %I.dispatch_reversals', s);
    IF s = 'cooker' THEN
      EXECUTE 'CREATE POLICY dispatch_reversals_read ON cooker.dispatch_reversals FOR SELECT TO authenticated USING (cooker.is_member())';
      EXECUTE 'DROP POLICY IF EXISTS cooker_members_only ON cooker.dispatch_reversals';
      EXECUTE 'CREATE POLICY cooker_members_only ON cooker.dispatch_reversals AS RESTRICTIVE FOR ALL TO authenticated USING (cooker.is_member()) WITH CHECK (cooker.is_member())';
    ELSE
      EXECUTE 'CREATE POLICY dispatch_reversals_read ON public.dispatch_reversals FOR SELECT TO authenticated USING (true)';
    END IF;

    -- reversal rows are history: never changed or removed
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.guard_dispatch_history() RETURNS trigger LANGUAGE plpgsql SET search_path = ''
      AS $b$ BEGIN
        IF TG_TABLE_NAME = 'dispatch_reversals' THEN RAISE EXCEPTION 'Dispatch reversals cannot be changed or deleted' USING ERRCODE = 'P0001'; END IF;
        IF TG_OP = 'UPDATE' AND (NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.warehouse_item_id IS DISTINCT FROM OLD.warehouse_item_id OR NEW.order_id IS DISTINCT FROM OLD.order_id) THEN
          RAISE EXCEPTION 'A dispatch record cannot be edited; reverse it instead' USING ERRCODE = 'P0001';
        END IF;
        RETURN COALESCE(NEW, OLD);
      END $b$$f$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS guard_dispatch_reversals ON %I.dispatch_reversals', s);
    EXECUTE format('CREATE TRIGGER guard_dispatch_reversals BEFORE UPDATE OR DELETE ON %I.dispatch_reversals FOR EACH ROW EXECUTE FUNCTION %I.guard_dispatch_history()', s, s);
    EXECUTE format('DROP TRIGGER IF EXISTS guard_dispatch_rows ON %I.warehouse_dispatches', s);
    EXECUTE format('CREATE TRIGGER guard_dispatch_rows BEFORE UPDATE ON %I.warehouse_dispatches FOR EACH ROW EXECUTE FUNCTION %I.guard_dispatch_history()', s, s);

    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.can_reverse_dispatch() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $b$ SELECT auth.uid() IS NOT NULL AND EXISTS (
        SELECT 1 FROM %1$I.profiles p WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false
          AND (p.role = 'admin' OR EXISTS (SELECT 1 FROM %1$I.role_permissions rp WHERE rp.role = p.role AND rp.permission = 'reverse_dispatch'))) $b$$f$, s);

    -- reverse ONE original dispatch row; internal helper used by the order-level function
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I._reverse_dispatch_row(p_dispatch_id uuid, p_reason text) RETURNS numeric
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE d %1$I.warehouse_dispatches%%ROWTYPE; it %1$I.warehouse_items%%ROWTYPE; inv record;
      BEGIN
        SELECT * INTO d FROM %1$I.warehouse_dispatches WHERE id = p_dispatch_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch record not found' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM %1$I.dispatch_reversals WHERE dispatch_id = d.id) THEN
          RAISE EXCEPTION 'This dispatch was already reversed' USING ERRCODE = 'P0001';
        END IF;
        SELECT * INTO it FROM %1$I.warehouse_items WHERE id = d.warehouse_item_id FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Cannot reverse: the warehouse stock row for %% no longer exists', coalesce(d.item_name, 'this item') USING ERRCODE = 'P0001';
        END IF;
        IF d.bill_no IS NOT NULL THEN
          SELECT i.invoice_number, i.status INTO inv FROM %1$I.invoices i
           WHERE i.bill_no = d.bill_no AND (d.order_id IS NULL OR i.order_id = d.order_id) AND i.status <> 'cancelled' LIMIT 1;
          IF FOUND THEN
            RAISE EXCEPTION 'Cannot reverse: invoice %% (%%) was raised for bill %%. Reverse that invoice first', inv.invoice_number, inv.status, d.bill_no USING ERRCODE = 'P0001';
          END IF;
          IF EXISTS (SELECT 1 FROM %1$I.shipments sh WHERE sh.warehouse_item_id = d.warehouse_item_id AND sh.bill_no = d.bill_no) THEN
            RAISE EXCEPTION 'Cannot reverse: a shipment was recorded for bill %%. Remove the shipment first', d.bill_no USING ERRCODE = 'P0001';
          END IF;
        END IF;

        UPDATE %1$I.warehouse_items
           SET quantity = round(quantity + d.quantity, 3),
               status = 'in_warehouse', exit_date = NULL, updated_at = now()
         WHERE id = it.id;
        INSERT INTO %1$I.dispatch_reversals (order_id, dispatch_id, warehouse_item_id, quantity_restored, reason, reversed_by)
        VALUES (coalesce(d.order_id, '00000000-0000-0000-0000-000000000000'), d.id, d.warehouse_item_id, d.quantity, btrim(p_reason), auth.uid());
        RETURN d.quantity;
      END $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I._reverse_dispatch_row(uuid, text) FROM PUBLIC, anon, authenticated', s);

    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.reverse_order_dispatch(p_order_id uuid, p_reason text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE o %1$I.orders%%ROWTYPE; r record; v_reason text := btrim(coalesce(p_reason, '')); v_rows int := 0; v_qty numeric := 0; q numeric;
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF NOT %1$I.can_reverse_dispatch() THEN RAISE EXCEPTION 'You do not have permission to reverse dispatches' USING ERRCODE = 'P0001'; END IF;
        IF length(v_reason) < 5 THEN RAISE EXCEPTION 'Enter a reason of at least 5 characters' USING ERRCODE = 'P0001'; END IF;
        SELECT * INTO o FROM %1$I.orders WHERE id = p_order_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0001'; END IF;

        FOR r IN SELECT d.id FROM %1$I.warehouse_dispatches d
                  WHERE d.order_id = p_order_id AND NOT EXISTS (SELECT 1 FROM %1$I.dispatch_reversals x WHERE x.dispatch_id = d.id)
                  ORDER BY d.created_at DESC
        LOOP
          q := %1$I._reverse_dispatch_row(r.id, v_reason);
          v_rows := v_rows + 1; v_qty := v_qty + q;
        END LOOP;

        IF v_rows = 0 THEN
          IF o.status <> 'dispatched' THEN
            RAISE EXCEPTION 'Nothing to reverse: this order has no active dispatch' USING ERRCODE = 'P0001';
          END IF;
          -- status-only dispatch: no stock moved originally, so none is restored
          INSERT INTO %1$I.dispatch_reversals (order_id, quantity_restored, reason, reversed_by) VALUES (p_order_id, 0, v_reason, auth.uid());
        END IF;

        UPDATE %1$I.orders SET status = 'completed', updated_at = now() WHERE id = p_order_id AND status = 'dispatched';
        RETURN jsonb_build_object('ok', true, 'movements_reversed', v_rows, 'quantity_restored', v_qty);
      END $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.reverse_order_dispatch(uuid, text) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.reverse_order_dispatch(uuid, text) TO authenticated', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.can_reverse_dispatch() FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.can_reverse_dispatch() TO authenticated', s);
    EXECUTE format($f$INSERT INTO %I.role_permissions (role, permission) VALUES ('admin','reverse_dispatch') ON CONFLICT DO NOTHING$f$, s);
  END LOOP;
END
$mig$;
