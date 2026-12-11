-- 00101: Cooker purchase orders have the approval columns on production, but a database rebuilt from the repo
-- history does not (the approval migration is sorted after the Cooker schema was cloned and only touches public).
-- Idempotent: a no-op on production. Staging/fresh databases only until release is approved.
ALTER TABLE cooker.purchase_orders
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending_approval',
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_notes TEXT;
DO $m$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cooker.purchase_orders'::regclass AND conname = 'purchase_orders_approval_status_check') THEN
    ALTER TABLE cooker.purchase_orders ADD CONSTRAINT purchase_orders_approval_status_check CHECK (approval_status IN ('pending_approval', 'approved', 'rejected'));
  END IF;
END $m$;
