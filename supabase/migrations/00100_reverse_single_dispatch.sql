-- 00100: reverse one dispatch row by id (needed for stock dispatched without a customer order, and for reversing
-- a single line). Same rules as reverse_order_dispatch (00099). STAGING ONLY until release is approved.
DO $mig$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','cooker'] LOOP
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.reverse_dispatch(p_dispatch_id uuid, p_reason text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE v_reason text := btrim(coalesce(p_reason, '')); v_order uuid; v_qty numeric;
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF NOT %1$I.can_reverse_dispatch() THEN RAISE EXCEPTION 'You do not have permission to reverse dispatches' USING ERRCODE = 'P0001'; END IF;
        IF length(v_reason) < 5 THEN RAISE EXCEPTION 'Enter a reason of at least 5 characters' USING ERRCODE = 'P0001'; END IF;
        SELECT order_id INTO v_order FROM %1$I.warehouse_dispatches WHERE id = p_dispatch_id;
        v_qty := %1$I._reverse_dispatch_row(p_dispatch_id, v_reason);
        -- an order that was marked dispatched because this stock left is no longer fully dispatched
        IF v_order IS NOT NULL THEN
          UPDATE %1$I.orders SET status = 'completed', updated_at = now() WHERE id = v_order AND status = 'dispatched';
        END IF;
        RETURN jsonb_build_object('ok', true, 'quantity_restored', v_qty);
      END $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.reverse_dispatch(uuid, text) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.reverse_dispatch(uuid, text) TO authenticated', s);
  END LOOP;
END
$mig$;
