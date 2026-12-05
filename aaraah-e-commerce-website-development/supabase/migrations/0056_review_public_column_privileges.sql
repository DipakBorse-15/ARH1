-- 0056: restrict public review reads to the explicit fields used by the new frontend.
-- Apply to production ONLY after 0055 and the compatible frontend deployment
-- have been verified. No existing review records or admin RLS policies change.
BEGIN;

REVOKE SELECT ON TABLE public.reviews FROM PUBLIC, anon, authenticated;
REVOKE SELECT (user_id) ON TABLE public.reviews FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id, product_id, variant_id, reviewer_name,
  rating, title, body, status, created_at
) ON TABLE public.reviews TO anon, authenticated;

DO $$
BEGIN
  IF has_column_privilege('anon', 'public.reviews', 'user_id', 'SELECT')
     OR has_column_privilege('authenticated', 'public.reviews', 'user_id', 'SELECT') THEN
    RAISE EXCEPTION 'Review privacy check failed; transaction rolled back';
  END IF;
  IF NOT has_column_privilege('anon', 'public.reviews', 'body', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.reviews', 'id', 'SELECT')
     OR NOT has_function_privilege('authenticated', 'public.my_published_review_ids(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Review compatibility check failed; transaction rolled back';
  END IF;
END $$;

COMMIT;

SELECT
  has_column_privilege('anon', 'public.reviews', 'user_id', 'SELECT') AS anon_user_id_access,
  has_column_privilege('authenticated', 'public.reviews', 'user_id', 'SELECT') AS authenticated_user_id_access,
  has_column_privilege('anon', 'public.reviews', 'body', 'SELECT') AS public_review_body_access,
  has_function_privilege('authenticated', 'public.my_published_review_ids(uuid)', 'EXECUTE') AS own_review_helper_access;
