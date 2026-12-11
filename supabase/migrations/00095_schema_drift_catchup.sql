-- 00095: bring the migration history in line with the production schema.
-- Production has objects that were created outside migrations (stock_batches,
-- material_price_history, RLS on public.market_news). A database rebuilt from
-- the migrations alone therefore differs from production. This migration is
-- idempotent and a no-op on production; it exists so staging/fresh databases
-- match. Definitions were read from production (read-only) on 2026-12-11.

-- public ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id uuid NOT NULL,
  quantity_remaining numeric NOT NULL,
  unit_cost numeric NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  purchase_order_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.material_price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id uuid NOT NULL,
  price_per_unit numeric NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  supplier_id uuid,
  recorded_at date NOT NULL DEFAULT CURRENT_DATE,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.stock_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.market_news ENABLE ROW LEVEL SECURITY;

-- production policy, mirrored as-is (authenticated users only; flagged for review)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='stock_batches' AND policyname='service role bypass') THEN
    CREATE POLICY "service role bypass" ON public.stock_batches FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $$;

-- cooker ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cooker.stock_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id uuid NOT NULL REFERENCES cooker.materials(id) ON DELETE CASCADE,
  quantity_remaining numeric NOT NULL,
  unit_cost numeric NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  purchase_order_id uuid REFERENCES cooker.purchase_orders(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cooker.material_price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id uuid NOT NULL REFERENCES cooker.materials(id) ON DELETE CASCADE,
  price_per_unit numeric NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  supplier_id uuid REFERENCES cooker.suppliers(id) ON DELETE SET NULL,
  recorded_at date NOT NULL DEFAULT CURRENT_DATE,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cooker.stock_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE cooker.material_price_history ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stock_batches','material_price_history','market_news'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS cooker_members_only ON cooker.%I', t);
    EXECUTE format('CREATE POLICY cooker_members_only ON cooker.%I AS RESTRICTIVE FOR ALL TO authenticated USING (cooker.is_member()) WITH CHECK (cooker.is_member())', t);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='cooker' AND tablename='stock_batches' AND policyname='service role bypass') THEN
    CREATE POLICY "service role bypass" ON cooker.stock_batches FOR ALL TO authenticated USING (cooker.is_member()) WITH CHECK (cooker.is_member());
  END IF;
END $$;
