-- 0055: expose only the current customer's published review IDs, never their account UUID.
-- Additive, safe to deploy before the new frontend. Column privilege changes follow
-- after the new frontend has been deployed and verified.
BEGIN;

CREATE OR REPLACE FUNCTION public.my_published_review_ids(p_product_id uuid)
RETURNS TABLE(review_id uuid)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT r.id
  FROM public.reviews r
  WHERE auth.uid() IS NOT NULL
    AND r.user_id = auth.uid()
    AND r.product_id = p_product_id
    AND r.status = 'published';
$function$;

REVOKE ALL ON FUNCTION public.my_published_review_ids(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_published_review_ids(uuid)
  TO authenticated;

COMMIT;
