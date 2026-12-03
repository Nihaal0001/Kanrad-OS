-- Cooker portal: company identity setting (copied from Houseware, labelled as the Cookers division).
-- Everything else in app_settings (office location, PO notification emails) is left for the Cookers admin to set.
INSERT INTO cooker.app_settings (key, value)
SELECT 'org', jsonb_set(value, '{org_type}', '"Cookers Division"')
FROM public.app_settings WHERE key = 'org'
ON CONFLICT (key) DO NOTHING;
