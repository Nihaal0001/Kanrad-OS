-- 00096: auditable invoice reversal (both portals). DRAFT — applied to STAGING only, not production.
--
-- Rules implemented (decisions recorded in docs/QA-2026-12-10-tracking.md):
--   * Only admins, or roles holding the 'reverse_invoice' permission, can reverse an invoice.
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
    EXECUTE format('ALTER TABLE %I.invoices ADD COLUMN IF NOT EXISTS reversed_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.invoices ADD COLUMN IF NOT EXISTS reversed_by uuid', s);
    EXECUTE format('ALTER TABLE %I.invoices ADD COLUMN IF NOT EXISTS reversal_reason text', s);
    EXECUTE format('ALTER TABLE %I.invoices DROP CONSTRAINT IF EXISTS invoices_reversal_consistent', s);
    EXECUTE format($c$ALTER TABLE %I.invoices ADD CONSTRAINT invoices_reversal_consistent CHECK (
      (reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL)
      OR (reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND length(btrim(reversal_reason)) >= 5 AND status = 'cancelled'))$c$, s);

    -- who may reverse (admin, or a role that holds the explicit permission)
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.can_reverse_invoice() RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
      AS $b$
        SELECT auth.uid() IS NOT NULL AND EXISTS (
          SELECT 1 FROM %1$I.profiles p
          WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false
            AND (p.role = 'admin' OR EXISTS (
              SELECT 1 FROM %1$I.role_permissions rp WHERE rp.role = p.role AND rp.permission = 'reverse_invoice'))
        )
      $b$$f$, s);

    -- guard: reversed invoices are frozen; cancelling a posted invoice must go through reverse_invoice()
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.guard_invoice_reversal() RETURNS trigger
      LANGUAGE plpgsql SET search_path = ''
      AS $b$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.reversed_at IS NOT NULL THEN
            RAISE EXCEPTION 'A reversed invoice cannot be deleted' USING ERRCODE = 'P0001';
          END IF;
          RETURN OLD;
        END IF;
        IF OLD.reversed_at IS NOT NULL THEN
          RAISE EXCEPTION 'A reversed invoice cannot be changed' USING ERRCODE = 'P0001';
        END IF;
        IF coalesce(current_setting('kanrad.reversing', true), '') <> 'on' THEN
          IF NEW.reversed_at IS NOT NULL OR NEW.reversed_by IS NOT NULL OR NEW.reversal_reason IS NOT NULL THEN
            RAISE EXCEPTION 'Use Reverse invoice to reverse an invoice' USING ERRCODE = 'P0001';
          END IF;
          IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' AND OLD.status IS DISTINCT FROM 'draft' THEN
            RAISE EXCEPTION 'A posted invoice can only be cancelled with Reverse invoice (reason required)' USING ERRCODE = 'P0001';
          END IF;
        END IF;
        RETURN NEW;
      END
      $b$$f$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS guard_invoice_reversal ON %I.invoices', s);
    EXECUTE format('CREATE TRIGGER guard_invoice_reversal BEFORE UPDATE OR DELETE ON %I.invoices FOR EACH ROW EXECUTE FUNCTION %I.guard_invoice_reversal()', s, s);

    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION %1$I.reverse_invoice(p_invoice_id uuid, p_reason text) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
      AS $b$
      DECLARE
        v_inv %1$I.invoices%%ROWTYPE;
        v_reason text := btrim(coalesce(p_reason, ''));
        v_je uuid;
        v_new_je uuid;
        v_actor uuid;
      BEGIN
        IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in' USING ERRCODE = 'P0001'; END IF;
        IF NOT %1$I.can_reverse_invoice() THEN
          RAISE EXCEPTION 'You do not have permission to reverse invoices' USING ERRCODE = 'P0001';
        END IF;
        IF length(v_reason) < 5 THEN
          RAISE EXCEPTION 'Enter a reason of at least 5 characters' USING ERRCODE = 'P0001';
        END IF;

        SELECT * INTO v_inv FROM %1$I.invoices WHERE id = p_invoice_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0001'; END IF;
        IF v_inv.reversed_at IS NOT NULL THEN
          RAISE EXCEPTION 'This invoice was already reversed' USING ERRCODE = 'P0001';
        END IF;
        IF v_inv.status = 'cancelled' THEN
          RAISE EXCEPTION 'This invoice is already cancelled' USING ERRCODE = 'P0001';
        END IF;
        IF coalesce(v_inv.amount_paid, 0) > 0 OR EXISTS (SELECT 1 FROM %1$I.payments WHERE invoice_id = p_invoice_id) THEN
          RAISE EXCEPTION 'This invoice has payments recorded. Reverse the payments first, then reverse the invoice' USING ERRCODE = 'P0001';
        END IF;

        SELECT p.id INTO v_actor FROM %1$I.profiles p WHERE p.auth_id = auth.uid();

        PERFORM set_config('kanrad.reversing', 'on', true);
        UPDATE %1$I.invoices
           SET status = 'cancelled', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = v_reason,
               updated_at = now()
         WHERE id = p_invoice_id;
        PERFORM set_config('kanrad.reversing', 'off', true);

        -- mirror any posted journal entry; originals stay untouched
        SELECT id INTO v_je FROM %1$I.journal_entries
         WHERE reference_type = 'invoice' AND reference_id = p_invoice_id ORDER BY created_at LIMIT 1;
        IF v_je IS NOT NULL THEN
          INSERT INTO %1$I.journal_entries (entry_date, description, reference_type, reference_id)
          VALUES (current_date, 'Reversal of sales invoice ' || v_inv.invoice_number || ' — ' || v_reason, 'invoice_reversal', p_invoice_id)
          RETURNING id INTO v_new_je;
          INSERT INTO %1$I.journal_entry_lines (journal_entry_id, account_code, description, debit, credit)
          SELECT v_new_je, l.account_code, 'Reversal — ' || coalesce(l.description, ''), l.credit, l.debit
            FROM %1$I.journal_entry_lines l WHERE l.journal_entry_id = v_je;
        END IF;

        RETURN jsonb_build_object('ok', true, 'invoice_number', v_inv.invoice_number, 'journal_reversed', v_new_je IS NOT NULL, 'actor_profile', v_actor);
      END
      $b$$f$, s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.reverse_invoice(uuid, text) FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.reverse_invoice(uuid, text) TO authenticated', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.can_reverse_invoice() FROM PUBLIC, anon', s);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I.can_reverse_invoice() TO authenticated', s);

    EXECUTE format($f$INSERT INTO %I.role_permissions (role, permission) VALUES ('admin', 'reverse_invoice') ON CONFLICT DO NOTHING$f$, s);
  END LOOP;
END
$mig$;
