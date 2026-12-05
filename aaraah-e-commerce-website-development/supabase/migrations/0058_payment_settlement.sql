-- 0058: payment settlement with quantity-aware cart cleanup and durable refund intents.
-- Additive install. Existing razorpay_mark_paid stays compatible until Edge rollout.
-- No existing orders, payments or stock are modified at installation.
BEGIN;
CREATE TABLE IF NOT EXISTS public.payment_refund_intents (
  payment_id text PRIMARY KEY,
  order_id uuid NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 100),
  reason text NOT NULL CHECK (reason IN ('no_stock','duplicate_payment')),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','pending','processed','failed')),
  refund_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Retain refund audit records even if an admin subsequently removes an order.
ALTER TABLE public.payment_refund_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_refund_intents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.payment_refund_intents TO service_role;
CREATE INDEX IF NOT EXISTS idx_refund_intents_order ON public.payment_refund_intents(order_id);

CREATE OR REPLACE FUNCTION public.settle_razorpay_payment(p_order_id uuid, p_payment_id text, p_amount_paise bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_intent public.payment_refund_intents%ROWTYPE;
  v_result text;
  v_reason text;
  v_coupon public.coupons%ROWTYPE;
  v_total_used bigint;
  v_user_used bigint;
  v_cart record;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','missing'); END IF;
  IF v_order.payment_method <> 'razorpay' OR p_payment_id IS NULL OR btrim(p_payment_id)=''
     OR p_amount_paise IS NULL OR p_amount_paise < 100 OR p_amount_paise <> round(v_order.total*100) THEN
    RAISE EXCEPTION 'Payment details do not match order';
  END IF;
  SELECT * INTO v_intent FROM public.payment_refund_intents WHERE payment_id=p_payment_id;
  IF FOUND THEN
    IF v_intent.order_id <> p_order_id OR v_intent.amount_paise <> p_amount_paise THEN
      RAISE EXCEPTION 'Payment details do not match refund intent';
    END IF;
    RETURN jsonb_build_object('state','refund_required','reason',v_intent.reason,
      'refund_status',v_intent.status,'refund_id',v_intent.refund_id);
  END IF;
  IF v_order.payment_status IN ('paid','refunded') THEN
    IF v_order.razorpay_payment_id IS NOT DISTINCT FROM p_payment_id THEN
      RETURN jsonb_build_object('state',CASE WHEN v_order.payment_status='refunded' THEN 'legacy_refunded' ELSE 'already' END);
    END IF;
    v_reason := 'duplicate_payment';
  ELSIF EXISTS (SELECT 1 FROM public.payment_refund_intents WHERE order_id=p_order_id AND reason='no_stock') THEN
    -- Once a late payment has been assigned a refund, another callback cannot reopen this order.
    v_reason := 'duplicate_payment';
  ELSIF v_order.status='cancelled' THEN
    IF v_order.shipped_at IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id=p_order_id)
       OR EXISTS (SELECT 1 FROM public.order_items WHERE order_id=p_order_id AND variant_id IS NULL) THEN
      v_reason := 'no_stock';
    END IF;
    -- Reclaim a cancelled order's coupon usage under the same coupon lock used by checkout.
    -- Keep its original price; do not retroactively change the amount already paid.
    IF v_reason IS NULL AND v_order.coupon_code IS NOT NULL THEN
      SELECT c.* INTO v_coupon FROM public.coupons c
      JOIN public.coupon_redemptions r ON r.coupon_id=c.id
      WHERE r.order_id=p_order_id FOR UPDATE OF c;
      IF NOT FOUND THEN
        v_reason := 'no_stock';
      ELSE
        SELECT count(*),count(*) FILTER (WHERE r.user_id=v_order.user_id)
        INTO v_total_used,v_user_used
        FROM public.coupon_redemptions r JOIN public.orders o ON o.id=r.order_id
        WHERE r.coupon_id=v_coupon.id AND o.status<>'cancelled';
        IF (v_coupon.usage_limit IS NOT NULL AND v_total_used>=v_coupon.usage_limit)
           OR v_user_used>=v_coupon.per_user_limit THEN
          v_reason := 'no_stock';
        END IF;
      END IF;
    END IF;
  END IF;
  IF v_reason IS NULL THEN
    v_result := public.razorpay_mark_paid(p_order_id,p_payment_id);
    IF v_result IN ('no_stock','duplicate_payment') THEN v_reason := v_result;
    ELSIF v_result IN ('paid','reopened') THEN
      -- This runs in the payment transaction, exactly once. Buy Now does not
      -- touch the cart. A row added after checkout (including remove/re-add)
      -- is preserved; quantities above the purchased amount are retained.
      IF NOT v_order.buy_now THEN
        FOR v_cart IN
          SELECT c.id,c.quantity,i.qty
          FROM public.cart_items c
          JOIN (SELECT variant_id,sum(quantity)::int AS qty FROM public.order_items
            WHERE order_id=p_order_id AND variant_id IS NOT NULL GROUP BY variant_id) i
          ON i.variant_id=c.variant_id
          WHERE c.user_id=v_order.user_id AND c.created_at<=v_order.created_at
          ORDER BY c.id FOR UPDATE OF c
        LOOP
          IF v_cart.quantity<=v_cart.qty THEN
            DELETE FROM public.cart_items WHERE id=v_cart.id;
          ELSE
            UPDATE public.cart_items SET quantity=v_cart.quantity-v_cart.qty WHERE id=v_cart.id;
          END IF;
        END LOOP;
      END IF;
      RETURN jsonb_build_object('state',v_result);
    ELSE
      RETURN jsonb_build_object('state',v_result);
    END IF;
  END IF;
  INSERT INTO public.payment_refund_intents(payment_id,order_id,amount_paise,reason)
  VALUES(p_payment_id,p_order_id,p_amount_paise,v_reason);
  RETURN jsonb_build_object('state','refund_required','reason',v_reason,'refund_status','requested');
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_payment_refund(p_payment_id text,p_refund_id text,p_amount_paise bigint,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_intent public.payment_refund_intents%ROWTYPE;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('pending','processed','failed') OR p_refund_id IS NULL OR btrim(p_refund_id)='' THEN
    RAISE EXCEPTION 'Invalid refund confirmation';
  END IF;
  -- Lock order before intent, matching settlement lock order.
  PERFORM 1 FROM public.orders WHERE id=(SELECT order_id FROM public.payment_refund_intents WHERE payment_id=p_payment_id) FOR UPDATE;
  SELECT * INTO v_intent FROM public.payment_refund_intents WHERE payment_id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_intent.amount_paise IS DISTINCT FROM p_amount_paise OR
     (v_intent.refund_id IS NOT NULL AND v_intent.refund_id<>p_refund_id) THEN
    RAISE EXCEPTION 'Refund confirmation mismatch';
  END IF;
  IF v_intent.status='processed' OR (v_intent.status='failed' AND p_status='pending') THEN RETURN true; END IF;
  UPDATE public.payment_refund_intents SET refund_id=p_refund_id,status=p_status,updated_at=now()
    WHERE payment_id=p_payment_id;
  IF p_status='processed' AND v_intent.reason='no_stock' THEN
    UPDATE public.orders SET payment_status='refunded',razorpay_payment_id=p_payment_id
    WHERE id=v_intent.order_id AND status='cancelled' AND payment_status IN ('pending','failed')
      AND (razorpay_payment_id IS NULL OR razorpay_payment_id=p_payment_id);
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.settle_razorpay_payment(uuid,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settle_razorpay_payment(uuid,text,bigint) TO service_role;
REVOKE ALL ON FUNCTION public.record_payment_refund(text,text,bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_refund(text,text,bigint,text) TO service_role;
COMMIT;
