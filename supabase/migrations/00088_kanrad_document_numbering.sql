-- Kanrad document numbering, one series per portal so no number is ever issued twice:
--   Houseware (public): KH-ORD / KH-INV / KH-PO (already) + KH-CN (credit notes) + KH-SHP (shipments)
--   Cookers  (cooker):  KC-ORD / KC-INV / KC-PO              + KC-CN                + KC-SHP
-- Only the generator functions change; documents already issued keep their numbers.

DO $num$
DECLARE
  r record;
  def text;
  old_path text := current_setting('search_path');
  n_pub int := 0;
  n_coo int := 0;
  test_no text;
BEGIN
  SET LOCAL check_function_bodies = off;
  PERFORM set_config('search_path', '', true);

  -- Houseware: add the Kanrad prefix to credit notes and shipments
  FOR r IN SELECT p.oid FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
             AND (p.prosrc LIKE '%''CN-''%' OR p.prosrc LIKE '%''SHP-''%')
  LOOP
    def := replace(replace(pg_get_functiondef(r.oid), '''CN-''', '''KH-CN-'''), '''SHP-''', '''KH-SHP-''');
    EXECUTE def;
    n_pub := n_pub + 1;
  END LOOP;

  -- Cookers: its own KC series for everything
  FOR r IN SELECT p.oid FROM pg_proc p
           WHERE p.pronamespace = 'cooker'::regnamespace AND p.prokind = 'f'
             AND (p.prosrc LIKE '%''KH-%' OR p.prosrc LIKE '%''CN-''%' OR p.prosrc LIKE '%''SHP-''%')
  LOOP
    def := pg_get_functiondef(r.oid);
    def := replace(replace(replace(def, '''KH-', '''KC-'), '''CN-''', '''KC-CN-'''), '''SHP-''', '''KC-SHP-''');
    EXECUTE def;
    n_coo := n_coo + 1;
  END LOOP;

  PERFORM set_config('search_path', old_path, true);

  -- Self-test: issue one of each inside a sub-transaction, check the prefix, roll it back
  BEGIN
    INSERT INTO public.credit_notes (customer_name) VALUES ('zz') RETURNING credit_note_number INTO test_no;
    IF test_no NOT LIKE 'KH-CN-%' THEN RAISE EXCEPTION 'houseware credit note number is %', test_no; END IF;
    INSERT INTO public.shipments DEFAULT VALUES RETURNING shipment_number INTO test_no;
    IF test_no NOT LIKE 'KH-SHP-%' THEN RAISE EXCEPTION 'houseware shipment number is %', test_no; END IF;

    INSERT INTO cooker.purchase_orders (supplier_name) VALUES ('zz') RETURNING po_number INTO test_no;
    IF test_no NOT LIKE 'KC-PO-%' THEN RAISE EXCEPTION 'cooker PO number is %', test_no; END IF;
    INSERT INTO cooker.invoices (customer_name) VALUES ('zz') RETURNING invoice_number INTO test_no;
    IF test_no NOT LIKE 'KC-INV-%' THEN RAISE EXCEPTION 'cooker invoice number is %', test_no; END IF;
    INSERT INTO cooker.credit_notes (customer_name) VALUES ('zz') RETURNING credit_note_number INTO test_no;
    IF test_no NOT LIKE 'KC-CN-%' THEN RAISE EXCEPTION 'cooker credit note number is %', test_no; END IF;
    INSERT INTO cooker.shipments DEFAULT VALUES RETURNING shipment_number INTO test_no;
    IF test_no NOT LIKE 'KC-SHP-%' THEN RAISE EXCEPTION 'cooker shipment number is %', test_no; END IF;
    INSERT INTO cooker.orders (style_name, deadline) VALUES ('zz', CURRENT_DATE) RETURNING order_number INTO test_no;
    IF test_no NOT LIKE 'KC-ORD-%' THEN RAISE EXCEPTION 'cooker order number is %', test_no; END IF;

    -- Houseware orders/invoices/POs must still be KH
    INSERT INTO public.purchase_orders (supplier_name) VALUES ('zz') RETURNING po_number INTO test_no;
    IF test_no NOT LIKE 'KH-PO-%' THEN RAISE EXCEPTION 'houseware PO number is %', test_no; END IF;
    INSERT INTO public.invoices (customer_name) VALUES ('zz') RETURNING invoice_number INTO test_no;
    IF test_no NOT LIKE 'KH-INV-%' THEN RAISE EXCEPTION 'houseware invoice number is %', test_no; END IF;
    INSERT INTO public.orders (style_name, deadline) VALUES ('zz', CURRENT_DATE) RETURNING order_number INTO test_no;
    IF test_no NOT LIKE 'KH-ORD-%' THEN RAISE EXCEPTION 'houseware order number is %', test_no; END IF;

    RAISE EXCEPTION 'NUMBERING_OK_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'NUMBERING_OK_ROLLBACK' THEN RAISE; END IF;
  END;

  -- No stray old prefixes left in any generator
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'cooker'::regnamespace AND p.prosrc LIKE '%''KH-%') THEN
    RAISE EXCEPTION 'a cooker generator still issues KH- numbers';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'cooker'::regnamespace)
             AND (p.prosrc LIKE '%''CN-''%' OR p.prosrc LIKE '%''SHP-''%' OR p.prosrc LIKE '%JC-%')) THEN
    RAISE EXCEPTION 'an old document prefix (CN-/SHP-/JC-) is still in a generator';
  END IF;

  RAISE NOTICE 'numbering updated: % houseware functions, % cooker functions', n_pub, n_coo;
END
$num$;
