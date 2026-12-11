-- The auth signup trigger is SECURITY DEFINER. Keep object resolution fixed so
-- untrusted schemas cannot change which function or table it uses.
ALTER FUNCTION public.handle_new_auth_user() SET search_path = pg_catalog;
