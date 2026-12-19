-- Run after 00112 within the SAME transaction; never COMMIT these fixtures.
-- Uses an existing active admin identity, creates no users/orders/materials.
DO $test$
DECLARE s text; actor text; payload jsonb; n integer; saved_qty numeric; before_count integer; after_count integer;
BEGIN
  FOREACH s IN ARRAY ARRAY['public', 'cooker'] LOOP
    IF has_function_privilege('anon', format('%I.record_fg_opening(jsonb)', s), 'execute') THEN RAISE EXCEPTION 'Anonymous execute privilege'; END IF;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    BEGIN
      EXECUTE format('SELECT %I.record_fg_opening(''{}''::jsonb)', s);
      RAISE EXCEPTION 'Unauthenticated access was allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
    BEGIN
      EXECUTE format('SELECT %I.record_fg_opening(''{}''::jsonb)', s);
      RAISE EXCEPTION 'Nonmember access was allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    EXECUTE format('SELECT auth_id::text FROM %I.profiles WHERE role = ''admin'' AND is_active IS DISTINCT FROM false AND auth_id IS NOT NULL LIMIT 1', s) INTO actor;
    IF actor IS NULL THEN RAISE EXCEPTION 'No existing admin available for rollback-only test'; END IF;
    PERFORM set_config('request.jwt.claim.sub', actor, true);
    payload := jsonb_build_object('request_id', gen_random_uuid(), 'entry_date', '2026-12-18', 'source', 'ROLLBACK ONLY validation', 'rows', jsonb_build_array(jsonb_build_object('sku', 'ROLLBACK-FG-OPENING-ONLY', 'item_name', 'Rollback-only FG fixture', 'brand', 'Rollback', 'quantity', 0)));
    EXECUTE format('SELECT %I.record_fg_opening($1)', s) INTO n USING payload;
    IF n <> 1 THEN RAISE EXCEPTION 'Wrong row count'; END IF;
    EXECUTE format('SELECT %I.record_fg_opening($1)', s) INTO n USING payload;
    EXECUTE format('SELECT count(*), sum(quantity) FROM %I.warehouse_items WHERE sku = ''ROLLBACK-FG-OPENING-ONLY''', s) INTO n, saved_qty;
    IF n <> 1 OR saved_qty <> 0 THEN RAISE EXCEPTION 'Zero balance or retry failed'; END IF;
    EXECUTE format('SELECT count(*) FROM %I.audit_logs WHERE entity_type = ''fg_opening'' AND new_values->>''request_id'' = $1', s) INTO n USING payload->>'request_id';
    IF n <> 1 THEN RAISE EXCEPTION 'Audit missing or duplicated'; END IF;
    BEGIN
      EXECUTE format('SELECT %I.record_fg_opening($1)', s) USING jsonb_set(payload, '{source}', '"changed"');
      RAISE EXCEPTION 'Expected request conflict';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'Request already used%%' THEN RAISE; END IF;
    END;
    EXECUTE format('SELECT count(*) FROM %I.fg_opening_requests', s) INTO before_count;
    BEGIN
      EXECUTE format('SELECT %I.record_fg_opening($1)', s) USING jsonb_set(payload, '{request_id}', to_jsonb(gen_random_uuid()));
      RAISE EXCEPTION 'Expected SKU conflict';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'SKU already has warehouse history:%%' THEN RAISE; END IF;
    END;
    EXECUTE format('SELECT count(*) FROM %I.fg_opening_requests', s) INTO after_count;
    IF after_count <> before_count THEN RAISE EXCEPTION 'Failed batch left a request row'; END IF;
    payload := jsonb_set(payload, '{request_id}', to_jsonb(gen_random_uuid()));
    payload := jsonb_set(payload, '{rows}', jsonb_build_array(
      jsonb_build_object('sku', 'ROLLBACK-FG-FIRST-ONLY', 'item_name', 'First rollback row', 'brand', 'Rollback', 'quantity', 1.125),
      jsonb_build_object('sku', 'ROLLBACK-FG-OPENING-ONLY', 'item_name', 'Conflicting row', 'brand', 'Rollback', 'quantity', 2)
    ));
    BEGIN
      EXECUTE format('SELECT %I.record_fg_opening($1)', s) USING payload;
      RAISE EXCEPTION 'Expected all-or-nothing conflict';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'SKU already has warehouse history:%%' THEN RAISE; END IF;
    END;
    EXECUTE format('SELECT count(*) FROM %I.warehouse_items WHERE sku = ''ROLLBACK-FG-FIRST-ONLY''', s) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION 'Partial opening stock survived a failed batch'; END IF;
  END LOOP;
END;
$test$;
ROLLBACK;
