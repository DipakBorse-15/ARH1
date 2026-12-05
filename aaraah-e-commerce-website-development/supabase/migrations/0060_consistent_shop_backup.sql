-- 0060: service-only consistent logical backup of the allowlisted shop tables.
-- STABLE uses the calling statement's single MVCC snapshot for every read.
-- No table rows are changed and no backup is run by installing this migration.
BEGIN;
CREATE OR REPLACE FUNCTION public.shop_backup_snapshot()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_tables constant text[] := ARRAY[
    'products','product_variants','product_images','categories','collections',
    'category_collections','hero_slides','site_settings','profiles','addresses',
    'orders','order_items','coupons','coupon_redemptions','reviews','wishlist_items',
    'cart_items','payment_refund_intents'
  ];
  v_table text;
  v_rows jsonb;
  v_bytes bigint;
  v_total bigint := 0;
  v_limit constant bigint := 8 * 1024 * 1024;
  v_data jsonb := '{}'::jsonb;
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    -- Budget check before materializing the archive. Fixed identifiers only.
    EXECUTE format('SELECT coalesce(sum(octet_length(to_jsonb(t)::text)+2),0) FROM public.%I t',v_table) INTO v_bytes;
    v_total := v_total + v_bytes;
    IF v_total > v_limit THEN RETURN jsonb_build_object('state','size_limit'); END IF;
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)),''[]''::jsonb) FROM public.%I t',v_table) INTO v_rows;
    v_data := v_data || jsonb_build_object(v_table,v_rows);
  END LOOP;
  -- Explicit projection: never export password hashes, tokens, MFA or Auth metadata.
  SELECT coalesce(sum(octet_length(to_jsonb(u)::text)+2),0) INTO v_bytes
    FROM (SELECT id,email,created_at,last_sign_in_at,email_confirmed_at FROM auth.users) u;
  IF v_total + v_bytes > v_limit THEN RETURN jsonb_build_object('state','size_limit'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(u)),'[]'::jsonb) INTO v_rows
    FROM (SELECT id,email,created_at,last_sign_in_at,email_confirmed_at FROM auth.users) u;
  v_data := v_data || jsonb_build_object('auth_users',v_rows);
  RETURN jsonb_build_object('state','complete','snapshot_at',statement_timestamp(),'tables',v_data);
END;
$function$;
REVOKE ALL ON FUNCTION public.shop_backup_snapshot() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_backup_snapshot() TO service_role;
COMMIT;
