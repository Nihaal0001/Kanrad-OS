-- 00102: auditable PAYABLE (purchase bill) reversal, Option 1 (accounting only). STAGING ONLY, not production.
--   Physical stock is NEVER touched. purchase_bill_stock_info() tells the UI whether the bill's PO received stock,
--   so a warning can be shown. Option 2 (reverse stock) is deferred: FIFO/costing rules not settled.
--
-- Rules implemented (decisions recorded in docs/QA-2026-12-10-tracking.md):
--   * Only admins, or roles holding the 'reverse_payable' permission, can reverse an invoice.
--   * A reason (5+ characters) is required; actor and time are recorded on the invoice.
--   * The invoice keeps its number and rows; status becomes 'cancelled' and reversed_at is set.
--   * A reversed invoice is immutable (no update, no delete) and cannot be reversed twice.
--   * An invoice with payments cannot be reversed: reverse the payments first (one at a time, audited).
--   * Posted journal entries are never deleted: a mirror (debit/credit swapped) entry is added.
--   * 'cancelled' on a non-draft invoice can no longer be set by a plain UPDATE — only by this function.
-- Reports already exclude status 'cancelled' from outstanding and revenue.

DO $mig$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','cooker'] LOOP
    EXECUTE format('ALTER TABLE %I.purchase_invoices ADD COLUMN IF NOT EXISTS reversed_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.purchase_invoices ADD COLUMN IF NOT EXISTS reversed_by uuid', s);
    EXECUTE format('ALTER TABLE %I.purchase_invoices ADD COLUMN IF NOT EXISTS reversal_reason text', s);
    EXECUTE format('ALTER TABLE %I.purchase_invoices DROP CONSTRAINT IF EXISTS purchase_invoices_reversal_consistent', s);
    EXECUTE format($c$ALTER TABLE %I.purchase_invoices ADD CONSTRAINT purchase_invoices_reversal_consistent CHECK (
      (reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL)
      OR (reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND length(btrim(reversal_reason)) >= 5 AND status = 'cancelled'))$c$, s);

    -- who may reverse (admin, or a role that holds the explicit permission)
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.can_reverse_payable() RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $b$
        SELECT auth.uid() IS NOT NULL AND EXISTS (
          SELECT 1 FROM %1$I.profiles p
          WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false
            AND (p.role = 'admin' OR EXISTS (
              SELECT 1 FROM %1$I.role_permissions rp WHERE rp.role = p.role AND rp.permission = 'reverse_payable'))
        )
      $b$$f$, s);

    -- guard: reversed invoices are frozen; cancelling a posted invoice must go through reverse_purchase_invoice()
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.guard_purchase_invoice_reversal() RETURNS trigger
      LANGUAGE plpgsql SET search_path = ''
      AS $b$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.reversed_at IS NOT NULL THEN
            RAISE EXCEPTION 'A reversed purchase bill cannot be deleted' USING ERRCODE = 'P0001';
          END IF;
          RETURN OLD;
        END IF;
        IF OLD.reversed_at IS NOT NULL THEN
          RAISE EXCEPTION 'A reversed purchase bill cannot be changed' USING ERRCODE = 'P0001';
        END IF;
        IF coalesce(current_setting('kanrad.reversing', true), '') <> 'on' THEN
          IF NEW.reversed_at IS NOT NULL OR NEW.reversed_by IS NOT NULL OR NEW.reversal_reason IS NOT NULL THEN
            RAISE EXCEPTION 'Use Reverse bill to reverse a purchase bill' USING ERRCODE = 'P0001';
          END IF;
          IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' AND OLD.status IS DISTINCT FROM 'draft' THEN
            RAISE EXCEPTION 'A posted purchase bill can only be cancelled with Reverse bill (reason required)' USING ERRCODE = 'P0001';
          END IF;
        END IF;
        RETURN NEW;
      END
      $b$$f$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS guard_purchase_invoice_reversal ON %I.purchase_invoices', s);
    EXECUTE format('CREATE TRIGGER guard_purchase_invoice_reversal BEFORE UPDATE OR DELETE ON %I.purchase_invoices FOR EACH ROW EXECUTE FUNCTION %I.guard_purchase_invoice_reversal()', s, s);

    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.reverse_purchase_invoice(p_bill_id uuid, p_reason text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE
        v_inv %1$I.purchase_invoices%%ROWTYPE;
        v_reason text := btrim(coalesce(p_reason, ''));
        v_je uuid;
        v_new_je uuid;
        v_actor uuid;
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF NOT %1$I.can_reverse_payable() THEN
          RAISE EXCEPTION 'You do not have permission to reverse invoices' USING ERRCODE = 'P0001';
        END IF;
        IF length(v_reason) < 5 THEN
          RAISE EXCEPTION 'Enter a reason of at least 5 characters' USING ERRCODE = 'P0001';
        END IF;

        SELECT * INTO v_inv FROM %1$I.purchase_invoices WHERE id = p_bill_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Purchase bill not found' USING ERRCODE = 'P0001'; END IF;
        IF v_inv.reversed_at IS NOT NULL THEN
          RAISE EXCEPTION 'This purchase bill was already reversed' USING ERRCODE = 'P0001';
        END IF;
        IF v_inv.status = 'cancelled' THEN
          RAISE EXCEPTION 'This purchase bill is already cancelled' USING ERRCODE = 'P0001';
        END IF;
        IF coalesce(v_inv.amount_paid, 0) > 0 OR EXISTS (SELECT 1 FROM %1$I.purchase_payments WHERE purchase_invoice_id = p_bill_id) THEN
          RAISE EXCEPTION 'This purchase bill has payments recorded. Reverse the payments first, then reverse the bill' USING ERRCODE = 'P0001';
        END IF;

        SELECT p.id INTO v_actor FROM %1$I.profiles p WHERE p.auth_id = auth.uid();

        PERFORM set_config('kanrad.reversing', 'on', true);
        UPDATE %1$I.purchase_invoices
           SET status = 'cancelled', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = v_reason,
               updated_at = now()
         WHERE id = p_bill_id;
        PERFORM set_config('kanrad.reversing', 'off', true);

        -- mirror any posted journal entry; originals stay untouched
        SELECT id INTO v_je FROM %1$I.journal_entries
         WHERE reference_type = 'purchase_invoice' AND reference_id = p_bill_id ORDER BY created_at LIMIT 1;
        IF v_je IS NOT NULL THEN
          INSERT INTO %1$I.journal_entries (entry_date, description, reference_type, reference_id)
          VALUES (current_date, 'Reversal of purchase bill ' || coalesce(v_inv.invoice_number, v_inv.id::text) || ' — ' || v_reason, 'purchase_invoice_reversal', p_bill_id)
          RETURNING id INTO v_new_je;
          INSERT INTO %1$I.journal_entry_lines (journal_entry_id, account_code, description, debit, credit)
          SELECT v_new_je, l.account_code, 'Reversal — ' || coalesce(l.description, ''), l.credit, l.debit
            FROM %1$I.journal_entry_lines l WHERE l.journal_entry_id = v_je;
        END IF;

        RETURN jsonb_build_object('ok', true, 'invoice_number', coalesce(v_inv.invoice_number, v_inv.id::text), 'journal_reversed', v_new_je IS NOT NULL, 'actor_profile', v_actor);
      END
      $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.reverse_purchase_invoice(uuid, text) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.reverse_purchase_invoice(uuid, text) TO authenticated', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.can_reverse_payable() FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.can_reverse_payable() TO authenticated', s);


    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.purchase_bill_stock_info(p_bill_id uuid) RETURNS jsonb
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $b$
        SELECT jsonb_build_object(
          'receipt_count', count(r.id),
          'received_quantity', coalesce(sum(r.quantity), 0))
        FROM %1$I.purchase_invoices i
        JOIN %1$I.purchase_order_items poi ON poi.purchase_order_id = i.purchase_order_id
        JOIN %1$I.purchase_order_receipts r ON r.purchase_order_item_id = poi.id
        WHERE i.id = p_bill_id AND auth.uid() IS NOT NULL
      $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.purchase_bill_stock_info(uuid) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.purchase_bill_stock_info(uuid) TO authenticated', s);

    EXECUTE format($f$INSERT INTO %I.role_permissions (role, permission) VALUES ('admin', 'reverse_payable') ON CONFLICT DO NOTHING$f$, s);
  END LOOP;
END
$mig$;
