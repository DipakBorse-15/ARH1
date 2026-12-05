\set ON_ERROR_STOP on
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT null::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
\ir ../../supabase/migrations/0001_schema.sql
\ir ../../supabase/migrations/0016_order_cancel_and_stock.sql
\ir ../../supabase/migrations/0032_sync_coupons_reviews_wishlist.sql
\ir ../../supabase/migrations/0051_coupon_rebuild_consistency.sql
ALTER TABLE public.orders ADD COLUMN payment_reference text,
 ADD COLUMN cancel_reason text, ADD COLUMN razorpay_order_id text,
 ADD COLUMN razorpay_payment_id text, ADD COLUMN paid_at timestamptz, ADD COLUMN IF NOT EXISTS shipped_at timestamptz,
 ADD COLUMN buy_now boolean NOT NULL DEFAULT false;
\ir ../../supabase/migrations/0053_order_stock_safeguards.sql
\ir ../../supabase/migrations/0054_order_status_guard_rebuild.sql
\ir ../../supabase/migrations/0057_atomic_checkout_reservation.sql
create or replace function public.razorpay_mark_paid(p_order_id uuid, p_payment_id text)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  v public.orders%rowtype;
begin
  select * into v from public.orders where id = p_order_id for update;
  if not found then
    return 'missing';
  end if;

  if v.payment_status in ('paid', 'refunded') then
    if v.razorpay_payment_id is not distinct from p_payment_id then
      return 'already';
    end if;
    return 'duplicate_payment';
  end if;

  if v.status = 'cancelled' then
    begin
      update public.orders
      set status = 'confirmed',
          payment_status = 'paid',
          razorpay_payment_id = p_payment_id,
          paid_at = now(),
          cancel_reason = null
      where id = p_order_id;
    exception when raise_exception then
      -- "Not enough stock to reopen this order": the whole update is rolled back
      return 'no_stock';
    end;
    return 'reopened';
  end if;

  update public.orders
  set status = case when status = 'pending' then 'confirmed' else status end,
      payment_status = 'paid',
      razorpay_payment_id = p_payment_id,
      paid_at = now()
  where id = p_order_id;
  return 'paid';
end;
$$;

revoke all on function public.razorpay_mark_paid(uuid, text) from public, anon, authenticated;
grant execute on function public.razorpay_mark_paid(uuid, text) to service_role;


\ir ../../supabase/migrations/0058_payment_settlement.sql
INSERT INTO auth.users(id,email) VALUES
 ('10000000-0000-0000-0000-000000000001','one@example.test'),
 ('10000000-0000-0000-0000-000000000002','two@example.test'),
 ('10000000-0000-0000-0000-000000000003','three@example.test');
INSERT INTO public.categories(id,name,slug) VALUES ('20000000-0000-0000-0000-000000000001','Test','test');
INSERT INTO public.products(id,name,slug,category_id) VALUES ('30000000-0000-0000-0000-000000000001','Synthetic product','synthetic','20000000-0000-0000-0000-000000000001');
INSERT INTO public.product_variants(id,product_id,sku,price,stock_quantity) VALUES
 ('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','S1',100,2),
 ('40000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001','S2',200,0),
 ('40000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000001','S3',150,10);
INSERT INTO public.coupons(code,discount_type,discount_value,usage_limit,per_user_limit) VALUES ('TEST','flat',10,1,1);
CREATE FUNCTION public.test_payload(v uuid, qty integer, code text DEFAULT '') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('items',jsonb_build_array(jsonb_build_object('variant_id',v,'quantity',qty)),
  'full_name','Synthetic','mobile','9999999999','email','one@example.test','address_line1','Test',
  'city','Surat','state','Gujarat','pincode','395001','payment_method','razorpay','coupon_code',code)
$$;
DO $$
DECLARE r jsonb; oid uuid; failed boolean;
BEGIN
  IF has_function_privilege('anon','public.reserve_checkout_order(uuid,jsonb)','execute')
    OR has_function_privilege('authenticated','public.reserve_checkout_order(uuid,jsonb)','execute')
    OR NOT has_function_privilege('service_role','public.reserve_checkout_order(uuid,jsonb)','execute') THEN
    RAISE EXCEPTION 'RPC permission mismatch';
  END IF;
  r := public.reserve_checkout_order('10000000-0000-0000-0000-000000000001',public.test_payload('40000000-0000-0000-0000-000000000001',1,'TEST'));
  oid := (r->>'id')::uuid;
  IF r->>'state' <> 'created' OR (r->>'total')::numeric <> 90 THEN RAISE EXCEPTION 'reservation mismatch'; END IF;
  IF (SELECT stock_quantity FROM public.product_variants WHERE sku='S1') <> 1 OR
     (SELECT count(*) FROM public.order_items WHERE order_id=oid) <> 1 OR
     (SELECT count(*) FROM public.coupon_redemptions WHERE order_id=oid) <> 1 THEN
    RAISE EXCEPTION 'reservation not atomic';
  END IF;
  r := public.reserve_checkout_order('10000000-0000-0000-0000-000000000001',public.test_payload('40000000-0000-0000-0000-000000000001',1,'TEST'));
  IF r->>'state' <> 'preparing' THEN RAISE EXCEPTION 'pending duplicate not blocked'; END IF;
  UPDATE public.orders SET razorpay_order_id='test_gateway' WHERE id=oid;
  r := public.reserve_checkout_order('10000000-0000-0000-0000-000000000001',public.test_payload('40000000-0000-0000-0000-000000000001',1,'TEST'));
  IF r->>'state' <> 'existing' OR (r->>'id')::uuid <> oid THEN RAISE EXCEPTION 'retry created duplicate'; END IF;
  failed := false;
  BEGIN
    PERFORM public.reserve_checkout_order('10000000-0000-0000-0000-000000000002',public.test_payload('40000000-0000-0000-0000-000000000003',1,'TEST'));
  EXCEPTION WHEN raise_exception THEN failed := true; END;
  IF NOT failed OR (SELECT count(*) FROM public.orders) <> 1 OR (SELECT stock_quantity FROM public.product_variants WHERE sku='S3') <> 10 THEN RAISE EXCEPTION 'coupon rollback failed'; END IF;
  failed := false;
  BEGIN
    PERFORM public.reserve_checkout_order('10000000-0000-0000-0000-000000000001',public.test_payload('40000000-0000-0000-0000-000000000002',1));
  EXCEPTION WHEN raise_exception THEN failed := true; END;
  IF NOT failed OR (SELECT status FROM public.orders WHERE id=oid) <> 'pending' OR (SELECT stock_quantity FROM public.product_variants WHERE sku='S1') <> 1 THEN RAISE EXCEPTION 'prior reservation rollback failed'; END IF;
  r := public.reserve_checkout_order('10000000-0000-0000-0000-000000000001',public.test_payload('40000000-0000-0000-0000-000000000003',2));
  IF r->>'state' <> 'created' OR (SELECT status FROM public.orders WHERE id=oid) <> 'cancelled'
     OR (SELECT stock_quantity FROM public.product_variants WHERE sku='S1') <> 2
     OR (SELECT stock_quantity FROM public.product_variants WHERE sku='S3') <> 8 THEN RAISE EXCEPTION 'replacement reservation incorrect'; END IF;
END $$;
\echo Sequential atomic checkout tests passed
