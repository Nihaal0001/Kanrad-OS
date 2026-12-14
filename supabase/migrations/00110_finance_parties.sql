-- Optional party links only where no party is stored already. Existing invoices,
-- credit notes and purchase bills keep their customer/supplier fields. Payments
-- and costings use their existing invoice/order relationships.
BEGIN;

DO $migration$
DECLARE s text; t text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public', 'cooker'] LOOP
    FOREACH t IN ARRAY ARRAY['expenses', 'journal_entries'] LOOP
      EXECUTE format('ALTER TABLE %I.%I
        ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES %I.customers(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS supplier_id uuid REFERENCES %I.suppliers(id) ON DELETE SET NULL', s, t, s, s);
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I.%I(customer_id)', 'idx_' || t || '_customer_id', s, t);
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I.%I(supplier_id)', 'idx_' || t || '_supplier_id', s, t);
      -- Columns are covered by the table's existing finance policies, including
      -- the restrictive membership gate from 00092 / 00108. Do not add a
      -- permissive policy or weaken those checks for these new columns.
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', s, t);
      EXECUTE format('COMMENT ON COLUMN %I.%I.customer_id IS %L', s, t, 'Optional customer party; existing finance and portal RLS applies.');
      EXECUTE format('COMMENT ON COLUMN %I.%I.supplier_id IS %L', s, t, 'Optional supplier party; existing finance and portal RLS applies.');
    END LOOP;
  END LOOP;
END
$migration$;

-- No backfill, NOT NULL constraints, amount changes or accounting triggers.
NOTIFY pgrst, 'reload schema';
COMMIT;
