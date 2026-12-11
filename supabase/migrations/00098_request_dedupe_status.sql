-- 00098: request_dedupe records WHAT happened to a submission, not just that it was seen.
-- DRAFT — applied to STAGING only, not production.
--   in_progress  claimed, business write not yet confirmed (a crash leaves this state; recoverable once stale)
--   completed    business write finished; result_type/result_id/result say what was created
--   failed       the write failed; the same request ID may be retried
-- Rows that existed before this migration were only ever written for requests that were running or done,
-- never released-on-failure, so they are treated as completed (legacy: no stored result).
DO $m$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public', 'cooker'] LOOP
    EXECUTE format('ALTER TABLE %I.request_dedupe ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT %L', s, 'completed');
    EXECUTE format('ALTER TABLE %I.request_dedupe ALTER COLUMN status SET DEFAULT %L', s, 'in_progress');
    EXECUTE format('ALTER TABLE %I.request_dedupe ADD COLUMN IF NOT EXISTS action text', s);
    EXECUTE format('ALTER TABLE %I.request_dedupe ADD COLUMN IF NOT EXISTS result_type text', s);
    EXECUTE format('ALTER TABLE %I.request_dedupe ADD COLUMN IF NOT EXISTS result_id uuid', s);
    EXECUTE format('ALTER TABLE %I.request_dedupe ADD COLUMN IF NOT EXISTS result jsonb', s);
    EXECUTE format('ALTER TABLE %I.request_dedupe ADD COLUMN IF NOT EXISTS error text', s);
    EXECUTE format('ALTER TABLE %I.request_dedupe ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now()', s);
    EXECUTE format('ALTER TABLE %I.request_dedupe DROP CONSTRAINT IF EXISTS request_dedupe_status_check', s);
    EXECUTE format($c$ALTER TABLE %I.request_dedupe ADD CONSTRAINT request_dedupe_status_check CHECK (status IN ('in_progress','completed','failed'))$c$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS request_dedupe_status_idx ON %I.request_dedupe (status, updated_at)', s);
    EXECUTE format('REVOKE ALL ON %I.request_dedupe FROM anon, authenticated', s);
  END LOOP;
END
$m$;
