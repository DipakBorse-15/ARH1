-- 0059: atomic, stale-state-checked catalogue ordering.
-- Additive installation; existing positions are not modified on install.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_reorder_collections(p_expected uuid[], p_order uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_current uuid[];
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  -- Briefly serialize all catalogue writes so inserts, deletions and reorders
  -- cannot invalidate the complete list between validation and update.
  LOCK TABLE public.collections IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(array_agg(id ORDER BY sort_order,name,id),'{}'::uuid[])
    INTO v_current FROM public.collections;
  IF p_expected IS DISTINCT FROM v_current THEN
    RAISE EXCEPTION 'Collection order changed. Refresh and try again.';
  END IF;
  IF p_order IS NULL OR cardinality(p_order) <> cardinality(v_current)
     OR NOT (p_order @> v_current AND v_current @> p_order) THEN
    RAISE EXCEPTION 'Invalid collection order';
  END IF;
  UPDATE public.collections c SET sort_order = r.position::integer
  FROM unnest(p_order) WITH ORDINALITY AS r(id,position)
  WHERE c.id=r.id AND c.sort_order IS DISTINCT FROM r.position::integer;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reorder_category_collections(p_category_id uuid,p_expected uuid[],p_order uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_current uuid[];
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  LOCK TABLE public.category_collections IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(array_agg(id ORDER BY sort_order,id),'{}'::uuid[])
    INTO v_current FROM public.category_collections WHERE category_id=p_category_id;
  IF p_expected IS DISTINCT FROM v_current THEN
    RAISE EXCEPTION 'Category collection order changed. Refresh and try again.';
  END IF;
  IF p_order IS NULL OR cardinality(p_order) <> cardinality(v_current)
     OR NOT (p_order @> v_current AND v_current @> p_order) THEN
    RAISE EXCEPTION 'Invalid category collection order';
  END IF;
  UPDATE public.category_collections c SET sort_order=r.position::integer
  FROM unnest(p_order) WITH ORDINALITY AS r(id,position)
  WHERE c.category_id=p_category_id AND c.id=r.id AND c.sort_order IS DISTINCT FROM r.position::integer;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_reorder_collections(uuid[],uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reorder_collections(uuid[],uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_reorder_category_collections(uuid,uuid[],uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reorder_category_collections(uuid,uuid[],uuid[]) TO authenticated;
COMMIT;
