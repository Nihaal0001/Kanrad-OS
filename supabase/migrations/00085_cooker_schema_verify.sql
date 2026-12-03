-- Verifies the cooker replica (00084) is complete and cannot mix with Houseware data.
-- Test rows are created inside a sub-transaction that is rolled back, so nothing is left behind.
-- If any check fails this migration raises and is NOT recorded as applied.

DO $verify$
DECLARE
  pub_n int; coo_n int;
  mid uuid; inv uuid;
  cs numeric; sub numeric;
  pub_stock_before numeric; pub_stock_after numeric;
  pub_tx_before int; pub_tx_after int;
  pub_inv_before int; pub_inv_after int;
BEGIN
  -- 1. Same shape
  SELECT count(*) INTO pub_n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname NOT LIKE 'restaurant\_%'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e');
  SELECT count(*) INTO coo_n FROM pg_class WHERE relnamespace = 'cooker'::regnamespace AND relkind = 'r';
  IF pub_n <> coo_n THEN RAISE EXCEPTION 'table count differs: public % vs cooker %', pub_n, coo_n; END IF;

  SELECT count(*) INTO pub_n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace AND c.relname NOT LIKE 'restaurant\_%';
  SELECT count(*) INTO coo_n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND c.relnamespace = 'cooker'::regnamespace;
  IF pub_n <> coo_n THEN RAISE EXCEPTION 'trigger count differs: public % vs cooker %', pub_n, coo_n; END IF;

  SELECT count(*) INTO pub_n FROM pg_policies WHERE schemaname = 'public' AND tablename NOT LIKE 'restaurant\_%';
  SELECT count(*) INTO coo_n FROM pg_policies WHERE schemaname = 'cooker';
  IF pub_n <> coo_n THEN RAISE EXCEPTION 'policy count differs: public % vs cooker %', pub_n, coo_n; END IF;

  SELECT count(*) INTO pub_n FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relname NOT LIKE 'restaurant\_%';
  SELECT count(*) INTO coo_n FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid WHERE c.relnamespace = 'cooker'::regnamespace;
  IF pub_n <> coo_n THEN RAISE EXCEPTION 'constraint count differs: public % vs cooker %', pub_n, coo_n; END IF;

  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'cooker'::regnamespace AND relname LIKE 'restaurant%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'cooker'::regnamespace AND proname LIKE 'restaurant%') THEN
    RAISE EXCEPTION 'restaurant objects leaked into cooker';
  END IF;

  -- 2. Behaviour: a cooker stock-in and a cooker bill must act on cooker rows only
  SELECT coalesce(sum(current_stock), 0) INTO pub_stock_before FROM public.materials;
  SELECT count(*) INTO pub_tx_before FROM public.stock_transactions;
  SELECT count(*) INTO pub_inv_before FROM public.purchase_invoices;

  BEGIN
    INSERT INTO cooker.materials (sku, name, unit) VALUES ('ZZ-VERIFY', 'verify material', 'pcs') RETURNING id INTO mid;
    INSERT INTO cooker.stock_transactions (material_id, type, quantity, reference_type) VALUES (mid, 'purchase_in', 5, 'manual');
    SELECT current_stock INTO cs FROM cooker.materials WHERE id = mid;
    IF cs IS DISTINCT FROM 5 THEN RAISE EXCEPTION 'cooker stock trigger did not update cooker.materials (got %)', cs; END IF;

    INSERT INTO cooker.purchase_invoices (supplier_name, invoice_number, status) VALUES ('verify supplier', 'ZZ-1', 'received') RETURNING id INTO inv;
    INSERT INTO cooker.purchase_invoice_items (purchase_invoice_id, description, quantity, unit_price) VALUES (inv, 'x', 2, 50);
    SELECT subtotal INTO sub FROM cooker.purchase_invoices WHERE id = inv;
    IF sub IS DISTINCT FROM 100 THEN RAISE EXCEPTION 'cooker bill subtotal trigger failed (got %)', sub; END IF;

    -- everything above must be invisible to Houseware, inside the same transaction
    SELECT coalesce(sum(current_stock), 0) INTO pub_stock_after FROM public.materials;
    SELECT count(*) INTO pub_tx_after FROM public.stock_transactions;
    SELECT count(*) INTO pub_inv_after FROM public.purchase_invoices;
    IF pub_stock_after <> pub_stock_before OR pub_tx_after <> pub_tx_before OR pub_inv_after <> pub_inv_before THEN
      RAISE EXCEPTION 'MIXING: a cooker write changed Houseware data';
    END IF;
    IF EXISTS (SELECT 1 FROM public.materials WHERE sku = 'ZZ-VERIFY') THEN
      RAISE EXCEPTION 'MIXING: cooker material appeared in public.materials';
    END IF;

    RAISE EXCEPTION 'VERIFY_OK_ROLLBACK';   -- undo the test rows
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'VERIFY_OK_ROLLBACK' THEN RAISE; END IF;
  END;

  IF EXISTS (SELECT 1 FROM cooker.materials WHERE sku = 'ZZ-VERIFY') THEN RAISE EXCEPTION 'test rows were not rolled back'; END IF;
  RAISE NOTICE 'cooker verification passed';
END
$verify$;
