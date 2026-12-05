-- 0057: atomic checkout reservation. Additive; does not change existing orders on install.
-- Apply before deploying the compatible create-order Edge Function. Only service_role may call it.
BEGIN;
CREATE OR REPLACE FUNCTION public.reserve_checkout_order(p_user_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item record;
  v_rows jsonb := '[]'::jsonb;
  v_items jsonb;
  v_existing_items jsonb;
  v_coupon_code text := upper(btrim(coalesce(p_payload->>'coupon_code','')));
  v_coupon_id uuid;
  v_applied_code text;
  v_discount numeric := 0;
  v_subtotal numeric := 0;
  v_price numeric;
  v_total numeric;
  v_buy_now boolean := coalesce((p_payload->>'buy_now')::boolean,false);
  v_hour bigint;
  v_day bigint;
  v_abandoned bigint;
  v_count int := 0;
  v_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_payload->>'payment_method' IS DISTINCT FROM 'razorpay'
     OR jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid checkout request';
  END IF;
  IF jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Invalid cart';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_payload->'items') AS i(variant_id uuid, quantity integer)
    WHERE i.variant_id IS NULL OR i.quantity IS NULL OR i.quantity NOT BETWEEN 1 AND 20
  ) THEN RAISE EXCEPTION 'Invalid cart quantity'; END IF;
  SELECT jsonb_agg(jsonb_build_object('variant_id', i.variant_id,'quantity', i.quantity) ORDER BY i.variant_id)
    INTO v_items
  FROM (
    SELECT variant_id, sum(quantity)::int AS quantity
    FROM jsonb_to_recordset(p_payload->'items') AS x(variant_id uuid, quantity integer)
    GROUP BY variant_id
  ) i;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_items) AS x(variant_id uuid, quantity integer) WHERE quantity > 20) THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 20';
  END IF;

  -- Serialize checkout requests from the same customer across all Edge instances.
  PERFORM pg_advisory_xact_lock(hashtextextended('aaraah-checkout:' || p_user_id::text,0));

  -- Lock current pending orders before checking retries or returning held stock.
  FOR v_order IN
    SELECT o.* FROM public.orders o
    WHERE o.user_id = p_user_id AND o.payment_method = 'razorpay'
      AND o.status = 'pending' AND o.payment_status = 'pending'
    ORDER BY o.created_at DESC, o.id
    FOR UPDATE
  LOOP
    IF v_order.created_at >= now() - interval '2 minutes' THEN
      IF v_order.razorpay_order_id IS NULL THEN
        RETURN jsonb_build_object('state','preparing');
      END IF;
      SELECT jsonb_agg(jsonb_build_object('variant_id',i.variant_id,'quantity',i.quantity) ORDER BY i.variant_id)
      INTO v_existing_items FROM public.order_items i WHERE i.order_id = v_order.id;
      IF v_order.buy_now = v_buy_now AND coalesce(v_order.coupon_code,'') = v_coupon_code
         AND v_existing_items = v_items THEN
        IF v_order.payment_reference IS NOT NULL THEN
          RAISE EXCEPTION 'Payment verification is already in progress. Please contact us.';
        END IF;
        UPDATE public.orders SET
          full_name = p_payload->>'full_name', mobile = p_payload->>'mobile',
          email = p_payload->>'email', address_line1 = p_payload->>'address_line1',
          address_line2 = nullif(p_payload->>'address_line2',''), city = p_payload->>'city',
          state = p_payload->>'state', pincode = p_payload->>'pincode'
        WHERE id = v_order.id;
        RETURN jsonb_build_object('state','existing','id',v_order.id,
          'order_number',v_order.order_number,'total',v_order.total,
          'created_at',v_order.created_at,'razorpay_order_id',v_order.razorpay_order_id);
      END IF;
    END IF;
  END LOOP;

  SELECT count(*) FILTER (WHERE created_at >= now() - interval '1 hour'),
         count(*), count(*) FILTER (WHERE status = 'cancelled' AND payment_status <> 'paid')
    INTO v_hour,v_day,v_abandoned
  FROM public.orders WHERE user_id = p_user_id AND created_at >= now() - interval '1 day';
  IF v_hour >= 8 OR v_day >= 25 OR v_abandoned >= 6 THEN
    RETURN jsonb_build_object('state','rate_limited');
  END IF;

  -- The existing status trigger restores stock. If anything later fails, this
  -- cancellation and restoration roll back with the new reservation.
  UPDATE public.orders SET status = 'cancelled', cancel_reason = 'abandoned'
  WHERE user_id = p_user_id AND payment_method = 'razorpay'
    AND status = 'pending' AND payment_status = 'pending';

  -- Lock inventory rows and their parent designs, then verify stock and snapshot prices.
  FOR v_item IN
    SELECT v.id, v.sku, v.color, v.price, v.sale_price, v.stock_quantity,
           v.active, v.is_available, p.active AS parent_active,
           p.category_id, p.name, p.brand, i.quantity,
           (SELECT im.url FROM public.product_images im WHERE im.variant_id = v.id
             ORDER BY im.sort_order, im.id LIMIT 1) AS image_url
    FROM jsonb_to_recordset(v_items) AS i(variant_id uuid, quantity integer)
    JOIN public.product_variants v ON v.id = i.variant_id
    JOIN public.products p ON p.id = v.product_id
    ORDER BY v.id FOR UPDATE OF v FOR SHARE OF p
  LOOP
    IF NOT v_item.active OR NOT v_item.parent_active OR NOT v_item.is_available
       OR v_item.stock_quantity < v_item.quantity THEN
      RAISE EXCEPTION 'An item is unavailable or has insufficient stock. Please refresh your cart.';
    END IF;
    IF v_item.category_id IS NOT NULL THEN
      PERFORM 1 FROM public.categories c WHERE c.id = v_item.category_id AND c.active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'An item is unavailable. Please refresh your cart.'; END IF;
    END IF;
    v_price := coalesce(v_item.sale_price,v_item.price);
    IF v_price IS NULL OR v_price <= 0 THEN
      RAISE EXCEPTION 'An item is unavailable. Please refresh your cart.';
    END IF;
    v_subtotal := v_subtotal + v_price * v_item.quantity;
    v_count := v_count + 1;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'variant_id',v_item.id,'product_name',v_item.name,'brand',v_item.brand,
      'color',v_item.color,'sku',v_item.sku,'quantity',v_item.quantity,
      'unit_price',v_price,'line_total',v_price*v_item.quantity,'image_url',v_item.image_url));
  END LOOP;
  IF v_count <> jsonb_array_length(v_items) THEN
    RAISE EXCEPTION 'An item is unavailable. Please refresh your cart.';
  END IF;

  IF v_coupon_code <> '' THEN
    -- All reservations for a coupon serialize on the same row. compute_coupon
    -- evaluates the latest committed usage while that row remains locked.
    PERFORM 1 FROM public.coupons c WHERE upper(c.code) = v_coupon_code AND c.active FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'This coupon code is not valid'; END IF;
    SELECT c.coupon_id,c.code,c.discount INTO v_coupon_id,v_applied_code,v_discount
    FROM public.compute_coupon(v_coupon_code,p_user_id,v_subtotal) c;
    IF NOT FOUND OR v_coupon_id IS NULL OR v_discount IS NULL OR v_discount < 0 OR v_discount > v_subtotal THEN
      RAISE EXCEPTION 'This coupon cannot be used';
    END IF;
  END IF;
  v_total := round(v_subtotal - v_discount,2);
  IF v_total < 1 THEN RAISE EXCEPTION 'Please add more items or use a smaller coupon.'; END IF;

  INSERT INTO public.orders (
    order_number,user_id,full_name,mobile,email,address_line1,address_line2,city,state,pincode,
    payment_method,payment_status,status,subtotal,shipping_fee,coupon_code,discount_amount,total,buy_now
  ) VALUES (
    public.generate_order_number(),p_user_id,p_payload->>'full_name',p_payload->>'mobile',
    p_payload->>'email',p_payload->>'address_line1',nullif(p_payload->>'address_line2',''),
    p_payload->>'city',p_payload->>'state',p_payload->>'pincode',
    'razorpay','pending','pending',v_subtotal,0,v_applied_code,v_discount,v_total,v_buy_now
  ) RETURNING * INTO v_order;

  INSERT INTO public.order_items(order_id,variant_id,product_name,brand,color,sku,quantity,unit_price,line_total,image_url)
  SELECT v_order.id,r.variant_id,r.product_name,r.brand,r.color,r.sku,r.quantity,r.unit_price,r.line_total,r.image_url
  FROM jsonb_to_recordset(v_rows) AS r(variant_id uuid, product_name text, brand text, color text, sku text,
    quantity int, unit_price numeric,line_total numeric,image_url text);

  IF v_coupon_id IS NOT NULL THEN
    INSERT INTO public.coupon_redemptions(coupon_id,order_id,user_id)
    VALUES (v_coupon_id,v_order.id,p_user_id);
  END IF;
  UPDATE public.product_variants v SET
    stock_quantity = v.stock_quantity - i.quantity,
    is_available = CASE WHEN v.stock_quantity - i.quantity <= 0 THEN false ELSE v.is_available END
  FROM jsonb_to_recordset(v_items) AS i(variant_id uuid, quantity integer)
  WHERE v.id = i.variant_id AND v.stock_quantity >= i.quantity;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> jsonb_array_length(v_items) THEN
    RAISE EXCEPTION 'An item has insufficient stock. Please refresh your cart.';
  END IF;

  RETURN jsonb_build_object('state','created','id',v_order.id,
    'order_number',v_order.order_number,'total',v_order.total,
    'created_at',v_order.created_at);
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_checkout_order(uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_checkout_order(uuid,jsonb) TO service_role;
COMMIT;
