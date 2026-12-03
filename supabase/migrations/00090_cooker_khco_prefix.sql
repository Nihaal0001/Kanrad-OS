-- Cookers document prefix is KHCO (e.g. KHCO-PO-...), replacing KC-. Cooker functions only;
-- Houseware (KH-) is untouched. The cooker portal has no documents yet, so nothing is renumbered.

DO $num$
DECLARE
  r record;
  def text;
  old_path text := current_setting('search_path');
  n int := 0;
  test_no text;
BEGIN
  SET LOCAL check_function_bodies = off;
  PERFORM set_config('search_path', '', true);

  FOR r IN SELECT p.oid FROM pg_proc p
           WHERE p.pronamespace = 'cooker'::regnamespace AND p.prokind = 'f' AND p.prosrc LIKE '%''KC-%'
  LOOP
    def := replace(pg_get_functiondef(r.oid), '''KC-', '''KHCO-');
    EXECUTE def;
    n := n + 1;
  END LOOP;

  PERFORM set_config('search_path', old_path, true);

  BEGIN
    INSERT INTO cooker.purchase_orders (supplier_name) VALUES ('zz') RETURNING po_number INTO test_no;
    IF test_no NOT LIKE 'KHCO-PO-%' THEN RAISE EXCEPTION 'cooker PO number is %', test_no; END IF;
    INSERT INTO cooker.invoices (customer_name) VALUES ('zz') RETURNING invoice_number INTO test_no;
    IF test_no NOT LIKE 'KHCO-INV-%' THEN RAISE EXCEPTION 'cooker invoice number is %', test_no; END IF;
    INSERT INTO cooker.credit_notes (customer_name) VALUES ('zz') RETURNING credit_note_number INTO test_no;
    IF test_no NOT LIKE 'KHCO-CN-%' THEN RAISE EXCEPTION 'cooker credit note number is %', test_no; END IF;
    INSERT INTO cooker.shipments DEFAULT VALUES RETURNING shipment_number INTO test_no;
    IF test_no NOT LIKE 'KHCO-SHP-%' THEN RAISE EXCEPTION 'cooker shipment number is %', test_no; END IF;
    INSERT INTO cooker.orders (style_name, deadline) VALUES ('zz', CURRENT_DATE) RETURNING order_number INTO test_no;
    IF test_no NOT LIKE 'KHCO-ORD-%' THEN RAISE EXCEPTION 'cooker order number is %', test_no; END IF;
    INSERT INTO public.purchase_orders (supplier_name) VALUES ('zz') RETURNING po_number INTO test_no;
    IF test_no NOT LIKE 'KH-PO-%' THEN RAISE EXCEPTION 'houseware PO number is %', test_no; END IF;
    RAISE EXCEPTION 'NUMBERING_OK_ROLLBACK';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'NUMBERING_OK_ROLLBACK' THEN RAISE; END IF;
  END;

  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'cooker'::regnamespace AND p.prosrc LIKE '%''KC-%') THEN
    RAISE EXCEPTION 'a cooker generator still issues KC- numbers';
  END IF;
  RAISE NOTICE 'cooker numbering updated: % functions', n;
END
$num$;
