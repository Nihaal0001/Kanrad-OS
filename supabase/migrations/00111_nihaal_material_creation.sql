-- Add Nihaal without removing Karthik or granting other admins insert access.
-- Preserve the existing policy name and every other RLS policy.
BEGIN;
DO $$
DECLARE portal_schema text;
BEGIN
  FOREACH portal_schema IN ARRAY ARRAY['public', 'cooker'] LOOP
    EXECUTE format($sql$
      ALTER POLICY materials_karthik_insert ON %I.materials
      WITH CHECK (
        auth.uid() IN (
          '495f2f28-9a16-43bf-bc46-15cac6dcdb22'::uuid,
          'f8372446-aeb6-4f03-bc52-46c871bced5f'::uuid
        )
        AND EXISTS (
          SELECT 1 FROM %I.profiles p
          WHERE p.auth_id = auth.uid() AND p.role = 'admin' AND p.is_active = true
        )
      )
    $sql$, portal_schema, portal_schema);
  END LOOP;
END $$;
COMMIT;
