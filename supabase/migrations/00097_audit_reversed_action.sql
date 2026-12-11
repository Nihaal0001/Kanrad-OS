-- 00097: allow the 'reversed' audit action (invoice / dispatch reversals). Staging only until release is approved.
DO $mig$
DECLARE s text; c text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','cooker'] LOOP
    FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = format('%I.audit_logs', s)::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%status_changed%' LOOP
      EXECUTE format('ALTER TABLE %I.audit_logs DROP CONSTRAINT %I', s, c);
    END LOOP;
    EXECUTE format($c$ALTER TABLE %I.audit_logs ADD CONSTRAINT audit_logs_action_check CHECK (action = ANY (ARRAY['created','updated','deleted','status_changed','approved','rejected','reversed']))$c$, s);
  END LOOP;
END
$mig$;
