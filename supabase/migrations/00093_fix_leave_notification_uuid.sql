-- QA 26: every leave request failed with "column reference_id is of type uuid but expression is of
-- type text". The new-leave notification trigger wrote NEW.id::text into notifications.reference_id,
-- which is a uuid. Both portals get the corrected trigger function (NEW.id is already a uuid).

DO $fix$
DECLARE
  s text;
  def text;
  old_path text := current_setting('search_path');
  wid uuid;
  note_ref uuid;
BEGIN
  SET LOCAL check_function_bodies = off;
  PERFORM set_config('search_path', '', true);

  FOREACH s IN ARRAY ARRAY['public', 'cooker'] LOOP
    SELECT pg_get_functiondef(p.oid) INTO def
    FROM pg_proc p WHERE p.pronamespace = s::regnamespace AND p.proname = 'notify_leave_request';
    IF def IS NULL THEN RAISE EXCEPTION 'notify_leave_request missing in %', s; END IF;
    IF def NOT LIKE '%NEW.id::text%' THEN RAISE EXCEPTION 'notify_leave_request in % does not match the expected shape', s; END IF;
    EXECUTE replace(def, 'NEW.id::text', 'NEW.id');
  END LOOP;

  PERFORM set_config('search_path', old_path, true);

  -- Self-test in each portal: a leave request must save and produce its notification, then roll back
  FOREACH s IN ARRAY ARRAY['public', 'cooker'] LOOP
    BEGIN
      EXECUTE format('SELECT id FROM %I.profiles ORDER BY created_at LIMIT 1', s) INTO wid;
      IF wid IS NULL THEN RAISE EXCEPTION 'no profile to test with in %', s; END IF;
      EXECUTE format('INSERT INTO %I.leaves (worker_id, leave_type, from_date, to_date) VALUES ($1, ''casual'', CURRENT_DATE, CURRENT_DATE)', s) USING wid;
      EXECUTE format('SELECT reference_id FROM %I.notifications WHERE type = ''leave_request'' ORDER BY created_at DESC LIMIT 1', s) INTO note_ref;
      IF note_ref IS NULL THEN RAISE EXCEPTION 'leave notification not created in %', s; END IF;
      RAISE EXCEPTION 'LEAVE_OK_ROLLBACK';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'LEAVE_OK_ROLLBACK' THEN RAISE; END IF;
    END;
  END LOOP;
END
$fix$;
