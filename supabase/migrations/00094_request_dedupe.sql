-- Server-side protection against duplicate form submissions (QA finding 1).
-- A create action first "claims" a key (user + action + payload hash). A second identical request inside
-- the window (double click, retry while the first is running) cannot claim it and is refused; a failed
-- first request releases its key so the user can retry. One table per portal; only the server touches it.

DO $m$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public', 'cooker'] LOOP
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.request_dedupe (
      key text PRIMARY KEY,
      created_at timestamptz NOT NULL DEFAULT now()
    )', s);
    EXECUTE format('ALTER TABLE %I.request_dedupe ENABLE ROW LEVEL SECURITY', s);
    EXECUTE format('REVOKE ALL ON %I.request_dedupe FROM anon, authenticated', s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS request_dedupe_created_idx ON %I.request_dedupe (created_at)', s);
  END LOOP;
END
$m$;
