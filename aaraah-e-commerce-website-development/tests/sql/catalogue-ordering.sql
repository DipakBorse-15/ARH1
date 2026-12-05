\set ON_ERROR_STOP on
\ir ../../supabase/migrations/0023_collection_order.sql
\ir ../../supabase/migrations/0024_category_collections.sql
-- Recreate the live MFA predicate using mock JWT claims, no real identities.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('aal',current_setting('test.aal',true)) $$;
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles WHERE user_id=auth.uid() AND role='admin') AND coalesce(auth.jwt()->>'aal'='aal2',false)
$$;
\ir ../../supabase/migrations/0059_atomic_catalogue_ordering.sql
INSERT INTO auth.users(id,email) VALUES ('10000000-0000-0000-0000-000000000099','admin@example.test');
UPDATE public.profiles SET role='admin' WHERE user_id='10000000-0000-0000-0000-000000000099';
INSERT INTO collections(id,name,slug,sort_order) VALUES
 ('50000000-0000-0000-0000-000000000001','One','one',1),
 ('50000000-0000-0000-0000-000000000002','Two','two',2);
INSERT INTO category_collections(id,category_id,collection_id,sort_order) VALUES
 ('60000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',1),
 ('60000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',2);
DO $$
DECLARE a uuid[] := ARRAY['50000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002']::uuid[];
 b uuid[] := ARRAY['60000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002']::uuid[];
 cat uuid := '20000000-0000-0000-0000-000000000001'; rejected boolean;
BEGIN
 IF has_function_privilege('anon','public.admin_reorder_collections(uuid[],uuid[])','execute') THEN RAISE EXCEPTION 'Anonymous grant'; END IF;
 PERFORM set_config('test.uid','10000000-0000-0000-0000-000000000099',true);
 PERFORM set_config('test.aal','aal1',true);
 rejected:=false;
 BEGIN PERFORM admin_reorder_collections(a,ARRAY[a[2],a[1]]); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'AAL1 allowed'; END IF;
 PERFORM set_config('test.aal','aal2',true);
 PERFORM admin_reorder_collections(a,ARRAY[a[2],a[1]]);
 IF (SELECT sort_order FROM collections WHERE id=a[2])<>1 THEN RAISE EXCEPTION 'Reorder failed'; END IF;
 rejected:=false;
 BEGIN PERFORM admin_reorder_collections(a,a); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected OR (SELECT sort_order FROM collections WHERE id=a[2])<>1 THEN RAISE EXCEPTION 'Stale reorder applied'; END IF;
 rejected:=false;
 BEGIN PERFORM admin_reorder_collections(ARRAY[a[2],a[1]],ARRAY[a[1],a[1]]); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Duplicate list accepted'; END IF;
 PERFORM admin_reorder_category_collections(cat,b,ARRAY[b[2],b[1]]);
 IF (SELECT sort_order FROM category_collections WHERE id=b[2])<>1 THEN RAISE EXCEPTION 'Category reorder failed'; END IF;
 rejected:=false;
 BEGIN PERFORM admin_reorder_category_collections(cat,b,b); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Stale category reorder applied'; END IF;
END $$;
\echo Catalogue ordering and MFA checks passed
