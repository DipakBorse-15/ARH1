\set ON_ERROR_STOP on
-- Minimal fixture for tables not needed by previous checkout tests.
CREATE TABLE public.hero_slides(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),image text);
CREATE TABLE public.site_settings(id boolean PRIMARY KEY DEFAULT true);
ALTER TABLE auth.users ADD COLUMN created_at timestamptz DEFAULT now(),
 ADD COLUMN last_sign_in_at timestamptz, ADD COLUMN email_confirmed_at timestamptz,
 ADD COLUMN encrypted_password text;
UPDATE auth.users SET encrypted_password='synthetic-excluded-value';
\ir ../../supabase/migrations/0060_consistent_shop_backup.sql
DO $$
DECLARE d jsonb;
BEGIN
 IF has_function_privilege('anon','public.shop_backup_snapshot()','execute')
 OR has_function_privilege('authenticated','public.shop_backup_snapshot()','execute')
 OR NOT has_function_privilege('service_role','public.shop_backup_snapshot()','execute')
 THEN RAISE EXCEPTION 'Backup permissions incorrect'; END IF;
 d:=public.shop_backup_snapshot();
 IF d->>'state' IS DISTINCT FROM 'complete' OR d->>'snapshot_at' IS NULL
 OR (SELECT count(*) FROM jsonb_object_keys(d->'tables'))<>19
 OR jsonb_array_length(d->'tables'->'orders')<>(SELECT count(*) FROM public.orders)
 OR jsonb_array_length(d->'tables'->'auth_users')<>(SELECT count(*) FROM auth.users)
 THEN RAISE EXCEPTION 'Backup snapshot incomplete'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(d->'tables'->'auth_users') u WHERE u ? 'encrypted_password' OR u ? 'raw_user_meta_data')
 THEN RAISE EXCEPTION 'Auth sensitive columns leaked'; END IF;
END $$;
SET ROLE service_role;
SELECT (public.shop_backup_snapshot()->>'state'='complete') AS service_snapshot_ok \gset
\if :service_snapshot_ok
\else
  \quit 1
\endif
RESET ROLE;
\echo Consistent logical backup and permission checks passed
