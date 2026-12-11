-- 00105: log_production_atomic — the whole "log daily production" write in ONE transaction (finding 4), both portals.
-- STAGING ONLY, not production.
--
-- Replaces ~20 sequential round trips in logDailyProduction with one call, and makes it all-or-nothing:
--   costing gate -> existing log -> stock sufficiency (under row locks) -> upsert log -> stock ledger rows
--   -> FIFO batch consumption (oldest received_at first) or return batch at current cost -> warehouse item -> order status.
-- Same rules as before: consume only the increase over the day's already-logged quantity, give material back when a
-- day's log is edited down, never change cost_per_unit (costing is untouched), per-piece quantities (unit conversion,
-- wastage) are computed by the app (single source: src/lib/costing.ts) and passed in as p_lines.
-- Unlike before, any failure rolls back everything (previously a partial failure left the log saved but stock half-updated).

DO $mig$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','cooker'] LOOP
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.log_production_atomic(
        p_order_id uuid, p_log_date date, p_produced integer, p_rejected integer, p_notes text,
        p_lines jsonb, p_product_sku text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = %1$I, public, pg_temp
      AS $b$
      DECLARE
        v_order %1$I.orders%%ROWTYPE;
        v_prev integer;
        v_delta integer;
        v_total integer;
        v_line record;
        v_mat record;
        v_need numeric;
        v_rem numeric;
        v_take numeric;
        v_batch record;
        v_short text[] := ARRAY[]::text[];
        v_next text;
        v_old_status text;
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF p_produced IS NULL OR p_produced < 0 OR coalesce(p_rejected, 0) < 0 THEN
          RAISE EXCEPTION 'Quantities cannot be negative' USING ERRCODE = 'P0001';
        END IF;

        -- serialise concurrent logs for the same order
        SELECT * INTO v_order FROM %1$I.orders WHERE id = p_order_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0001'; END IF;
        IF NOT EXISTS (SELECT 1 FROM %1$I.order_costings WHERE order_id = p_order_id) THEN
          RAISE EXCEPTION 'Complete costing for this order before logging production.' USING ERRCODE = 'P0001';
        END IF;

        SELECT quantity_produced INTO v_prev FROM %1$I.production_daily_logs WHERE order_id = p_order_id AND log_date = p_log_date;
        v_delta := p_produced - coalesce(v_prev, 0);

        -- sufficiency, with each material row locked in a stable order (no deadlocks, no oversell between parallel logs)
        IF v_delta > 0 THEN
          FOR v_line IN SELECT (l->>'material_id')::uuid AS material_id, (l->>'per_piece')::numeric AS per_piece
                          FROM jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l ORDER BY 1 LOOP
            SELECT id, name, unit, current_stock INTO v_mat FROM %1$I.materials WHERE id = v_line.material_id FOR UPDATE;
            IF NOT FOUND THEN CONTINUE; END IF;
            IF v_line.per_piece * v_delta > coalesce(v_mat.current_stock, 0) THEN
              v_short := v_short || format('%%s (need %%s %%s, have %%s)', v_mat.name, trim_scale(round(v_line.per_piece * v_delta, 2)), v_mat.unit, trim_scale(coalesce(v_mat.current_stock, 0)));
            END IF;
          END LOOP;
          IF array_length(v_short, 1) > 0 THEN
            RAISE EXCEPTION 'Not enough material in stock to log this production: %%. Raise a purchase order for the shortage first.', array_to_string(v_short, ', ') USING ERRCODE = 'P0001';
          END IF;
        END IF;

        INSERT INTO %1$I.production_daily_logs (order_id, log_date, quantity_produced, quantity_rejected, notes)
        VALUES (p_order_id, p_log_date, p_produced, coalesce(p_rejected, 0), nullif(p_notes, ''))
        ON CONFLICT (order_id, log_date) DO UPDATE
          SET quantity_produced = EXCLUDED.quantity_produced, quantity_rejected = EXCLUDED.quantity_rejected, notes = EXCLUDED.notes;

        SELECT coalesce(sum(quantity_produced), 0) INTO v_total FROM %1$I.production_daily_logs WHERE order_id = p_order_id;

        IF v_delta <> 0 THEN
          FOR v_line IN SELECT (l->>'material_id')::uuid AS material_id, (l->>'per_piece')::numeric AS per_piece
                          FROM jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l ORDER BY 1 LOOP
            v_need := round(v_line.per_piece * abs(v_delta) * 10000) / 10000;
            CONTINUE WHEN v_need <= 0;
            IF v_delta > 0 THEN
              INSERT INTO %1$I.stock_transactions (material_id, type, quantity, reference_type, reference_id, notes)
              VALUES (v_line.material_id, 'production_out', -v_need, 'order', p_order_id,
                      'Auto-consumed for ' || v_order.order_number || ' — ' || p_log_date);
              v_rem := v_need;
              FOR v_batch IN SELECT id, quantity_remaining FROM %1$I.stock_batches
                              WHERE material_id = v_line.material_id AND quantity_remaining > 0
                              ORDER BY received_at ASC, created_at ASC, id ASC FOR UPDATE LOOP
                EXIT WHEN v_rem <= 0;
                v_take := least(v_rem, v_batch.quantity_remaining);
                UPDATE %1$I.stock_batches SET quantity_remaining = v_batch.quantity_remaining - v_take WHERE id = v_batch.id;
                v_rem := v_rem - v_take;
              END LOOP;
            ELSE
              INSERT INTO %1$I.stock_transactions (material_id, type, quantity, reference_type, reference_id, notes)
              VALUES (v_line.material_id, 'return', v_need, 'order', p_order_id,
                      'Returned — ' || v_order.order_number || ' production log for ' || p_log_date || ' reduced');
              INSERT INTO %1$I.stock_batches (material_id, quantity_remaining, unit_cost)
              SELECT v_line.material_id, v_need, coalesce(m.cost_per_unit, 0) FROM %1$I.materials m WHERE m.id = v_line.material_id;
            END IF;
          END LOOP;
        END IF;

        INSERT INTO %1$I.warehouse_items (order_id, item_name, sku, quantity, unit)
        VALUES (p_order_id, v_order.product_variant, p_product_sku, v_total, 'pcs')
        ON CONFLICT (order_id) DO UPDATE
          SET item_name = EXCLUDED.item_name, sku = EXCLUDED.sku, quantity = EXCLUDED.quantity, unit = EXCLUDED.unit;

        v_old_status := v_order.status;
        IF v_order.status IN ('confirmed', 'in_production', 'completed') THEN
          v_next := CASE WHEN coalesce(v_order.total_quantity, 0) > 0 AND v_total >= v_order.total_quantity THEN 'completed' ELSE 'in_production' END;
          IF v_next IS DISTINCT FROM v_order.status THEN
            UPDATE %1$I.orders SET status = v_next WHERE id = p_order_id;
          END IF;
        END IF;

        RETURN jsonb_build_object('ok', true, 'delta', v_delta, 'total_produced', v_total,
          'order_number', v_order.order_number, 'old_status', v_old_status, 'new_status', coalesce(v_next, v_old_status));
      END
      $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.log_production_atomic(uuid, date, integer, integer, text, jsonb, text) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.log_production_atomic(uuid, date, integer, integer, text, jsonb, text) TO authenticated', s);
  END LOOP;
END
$mig$;
