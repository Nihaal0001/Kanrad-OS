-- 00103: invoice and payment creation as ONE database transaction together with their idempotency record.
-- DRAFT — applied to STAGING only, not production.
--
-- Why: the app used claim -> write -> mark-completed as separate round trips, so a crash between "write committed"
-- and "completed stored" could let a retry write a second invoice/payment after the stale-claim window.
-- Here the function claims the request key, writes the records and stores the result in a single transaction:
--   * commit  -> record + completed claim exist together; any retry gets the SAME record back, never a second one;
--   * crash / error / rollback -> neither the record nor the claim exists; a retry simply runs again;
--   * two concurrent calls with the same key serialise on the claim's primary key; the second sees the first's result.
-- The business inserts run as the CALLER (SECURITY INVOKER) so row-level security is unchanged; only the two tiny
-- claim helpers are SECURITY DEFINER (request_dedupe is closed to app users).
-- The invoker functions pin search_path to their own schema first (then public, pg_temp last) because the existing
-- row triggers (invoice numbering, journals, payment sync) refer to tables unqualified, exactly as under PostgREST.
DO $mig$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','cooker'] LOOP
    -- claim: returns NULL when this call owns the claim, else the stored result of the earlier completed call
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I._idem_claim(p_key text, p_action text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE v_row record;
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF p_key !~ ('^' || auth.uid()::text || ':' || p_action || ':[0-9a-fA-F-]{36}$') THEN
          RAISE EXCEPTION 'Invalid request key' USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO %1$I.request_dedupe (key, action, status) VALUES (p_key, p_action, 'in_progress')
          ON CONFLICT (key) DO NOTHING;
        IF FOUND THEN RETURN NULL; END IF;
        SELECT status, result INTO v_row FROM %1$I.request_dedupe WHERE key = p_key;
        IF v_row.status = 'completed' AND v_row.result IS NOT NULL THEN RETURN v_row.result; END IF;
        -- claimed by the older two-call path and unfinished/failed: take it over inside this transaction
        UPDATE %1$I.request_dedupe SET status = 'in_progress', updated_at = now(), error = NULL WHERE key = p_key AND status <> 'completed';
        IF FOUND THEN RETURN NULL; END IF;
        RETURN jsonb_build_object('alreadySaved', true);
      END $b$$f$, s);
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I._idem_complete(p_key text, p_action text, p_id uuid, p_result jsonb) RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      BEGIN
        IF p_key !~ ('^' || auth.uid()::text || ':') THEN RAISE EXCEPTION 'Invalid request key' USING ERRCODE = 'P0001'; END IF;
        UPDATE %1$I.request_dedupe SET status = 'completed', result_type = p_action, result_id = p_id, result = p_result, updated_at = now()
         WHERE key = p_key;
      END $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I._idem_claim(text, text) FROM PUBLIC, anon', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I._idem_complete(text, text, uuid, jsonb) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I._idem_claim(text, text) TO authenticated', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I._idem_complete(text, text, uuid, jsonb) TO authenticated', s);

    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.create_invoice_atomic(p_key text, p_invoice jsonb, p_items jsonb) RETURNS jsonb
      LANGUAGE plpgsql SECURITY INVOKER SET search_path = %1$I, public, pg_temp
      AS $b$
      DECLARE v_prev jsonb; v_inv %1$I.invoices%%ROWTYPE; v_result jsonb;
      BEGIN
        IF p_key IS NOT NULL THEN
          v_prev := %1$I._idem_claim(p_key, 'createInvoice');
          IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('alreadySaved', true); END IF;
        END IF;
        IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
          RAISE EXCEPTION 'An invoice needs at least one line item' USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO %1$I.invoices (order_id, customer_id, customer_name, customer_address, customer_gst, tax_rate,
                                   place_of_supply, reverse_charge, is_igst, issue_date, due_date, notes)
        VALUES (nullif(p_invoice->>'order_id','')::uuid, nullif(p_invoice->>'customer_id','')::uuid, p_invoice->>'customer_name',
                nullif(p_invoice->>'customer_address',''), nullif(p_invoice->>'customer_gst',''), (p_invoice->>'tax_rate')::numeric,
                nullif(p_invoice->>'place_of_supply',''), coalesce((p_invoice->>'reverse_charge')::boolean, false),
                coalesce((p_invoice->>'is_igst')::boolean, false), (p_invoice->>'issue_date')::date,
                nullif(p_invoice->>'due_date','')::date, nullif(p_invoice->>'notes',''))
        RETURNING * INTO v_inv;
        INSERT INTO %1$I.invoice_items (invoice_id, description, quantity, unit_price, hsn_code)
        SELECT v_inv.id, i->>'description', (i->>'quantity')::numeric, (i->>'unit_price')::numeric, nullif(i->>'hsn_code','')
          FROM jsonb_array_elements(p_items) i;
        v_result := jsonb_build_object('data', to_jsonb(v_inv));
        IF p_key IS NOT NULL THEN PERFORM %1$I._idem_complete(p_key, 'createInvoice', v_inv.id, v_result); END IF;
        RETURN v_result;
      END $b$$f$, s);

    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.create_payment_atomic(p_key text, p_payment jsonb) RETURNS jsonb
      LANGUAGE plpgsql SECURITY INVOKER SET search_path = %1$I, public, pg_temp
      AS $b$
      DECLARE v_prev jsonb; v_inv %1$I.invoices%%ROWTYPE; v_pay %1$I.payments%%ROWTYPE; v_owed numeric; v_amount numeric := (p_payment->>'amount')::numeric; v_result jsonb;
      BEGIN
        IF p_key IS NOT NULL THEN
          v_prev := %1$I._idem_claim(p_key, 'createPayment');
          IF v_prev IS NOT NULL THEN RETURN v_prev || jsonb_build_object('alreadySaved', true); END IF;
        END IF;
        -- lock the invoice so two different payments cannot both pass the balance check
        SELECT * INTO v_inv FROM %1$I.invoices WHERE id = (p_payment->>'invoice_id')::uuid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0001'; END IF;
        IF v_inv.status = 'cancelled' THEN RAISE EXCEPTION 'This invoice is cancelled.' USING ERRCODE = 'P0001'; END IF;
        v_owed := round(v_inv.total_amount - v_inv.amount_paid, 2);
        IF v_owed <= 0 THEN RAISE EXCEPTION 'Nothing is due on this invoice (balance is 0.00) - check that it has line items.' USING ERRCODE = 'P0001'; END IF;
        IF v_amount > v_owed + 0.005 THEN RAISE EXCEPTION 'Payment exceeds the balance due (%%).', to_char(v_owed, 'FM999999990.00') USING ERRCODE = 'P0001'; END IF;
        INSERT INTO %1$I.payments (invoice_id, amount, method, reference, payment_date, notes)
        VALUES (v_inv.id, v_amount, p_payment->>'method', nullif(p_payment->>'reference',''), (p_payment->>'payment_date')::date, nullif(p_payment->>'notes',''))
        RETURNING * INTO v_pay;
        v_result := jsonb_build_object('data', to_jsonb(v_pay));
        IF p_key IS NOT NULL THEN PERFORM %1$I._idem_complete(p_key, 'createPayment', v_pay.id, v_result); END IF;
        RETURN v_result;
      END $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.create_invoice_atomic(text, jsonb, jsonb) FROM PUBLIC, anon', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.create_payment_atomic(text, jsonb) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.create_invoice_atomic(text, jsonb, jsonb) TO authenticated', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.create_payment_atomic(text, jsonb) TO authenticated', s);
  END LOOP;
END
$mig$;
