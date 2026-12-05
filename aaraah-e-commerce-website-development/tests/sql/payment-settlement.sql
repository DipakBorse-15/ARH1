
\set ON_ERROR_STOP on
-- Separate fixtures; run after the checkout concurrency tests.
INSERT INTO auth.users(id,email) VALUES
 ('10000000-0000-0000-0000-000000000004','four@example.test'),
 ('10000000-0000-0000-0000-000000000005','five@example.test'),
 ('10000000-0000-0000-0000-000000000006','six@example.test');
UPDATE product_variants SET stock_quantity=20,is_available=true WHERE sku IN ('S1','S3');
INSERT INTO cart_items(user_id,variant_id,quantity,created_at) VALUES
 ('10000000-0000-0000-0000-000000000004','40000000-0000-0000-0000-000000000001',4,now()-interval '1 day'),
 ('10000000-0000-0000-0000-000000000005','40000000-0000-0000-0000-000000000003',3,now()-interval '1 day');
DO $$
DECLARE r jsonb; o1 uuid; o2 uuid; o3 uuid;
BEGIN
 IF has_function_privilege('anon','public.settle_razorpay_payment(uuid,text,bigint)','execute')
 OR has_function_privilege('authenticated','public.record_payment_refund(text,text,bigint,text)','execute')
 OR has_table_privilege('authenticated','public.payment_refund_intents','select')
 OR NOT has_function_privilege('service_role','public.settle_razorpay_payment(uuid,text,bigint)','execute')
 THEN RAISE EXCEPTION 'Settlement privilege mismatch'; END IF;
 r:=reserve_checkout_order('10000000-0000-0000-0000-000000000004',test_payload('40000000-0000-0000-0000-000000000001',2));
 o1:=(r->>'id')::uuid;
 r:=settle_razorpay_payment(o1,'synthetic_payment_1',20000);
 IF r->>'state'<>'paid' OR (SELECT quantity FROM cart_items WHERE user_id='10000000-0000-0000-0000-000000000004')<>2 THEN RAISE EXCEPTION 'cart settlement mismatch'; END IF;
 r:=settle_razorpay_payment(o1,'synthetic_payment_1',20000);
 IF r->>'state'<>'already' OR (SELECT quantity FROM cart_items WHERE user_id='10000000-0000-0000-0000-000000000004')<>2 THEN RAISE EXCEPTION 'repeat payment changed cart'; END IF;
 r:=settle_razorpay_payment(o1,'synthetic_payment_extra',20000);
 IF r->>'reason'<>'duplicate_payment' THEN RAISE EXCEPTION 'duplicate refund intent missing'; END IF;
 PERFORM record_payment_refund('synthetic_payment_extra','synthetic_refund_extra',20000,'processed');
 IF (SELECT payment_status FROM orders WHERE id=o1)<>'paid' THEN RAISE EXCEPTION 'duplicate refund changed paid order'; END IF;

 r:=reserve_checkout_order('10000000-0000-0000-0000-000000000005',test_payload('40000000-0000-0000-0000-000000000003',1)||'{"buy_now":true}'::jsonb);
 o2:=(r->>'id')::uuid;
 r:=settle_razorpay_payment(o2,'synthetic_payment_2',15000);
 IF r->>'state'<>'paid' OR (SELECT quantity FROM cart_items WHERE user_id='10000000-0000-0000-0000-000000000005')<>3 THEN RAISE EXCEPTION 'buy now changed cart'; END IF;

 r:=reserve_checkout_order('10000000-0000-0000-0000-000000000006',test_payload('40000000-0000-0000-0000-000000000001',1));
 o3:=(r->>'id')::uuid;
 UPDATE orders SET status='cancelled' WHERE id=o3;
 UPDATE product_variants SET stock_quantity=0,is_available=false WHERE sku='S1';
 r:=settle_razorpay_payment(o3,'synthetic_payment_3',10000);
 IF r->>'reason'<>'no_stock' OR r->>'refund_status'<>'requested' THEN RAISE EXCEPTION 'late-payment refund intent missing'; END IF;
 PERFORM record_payment_refund('synthetic_payment_3','synthetic_refund_3',10000,'pending');
 IF (SELECT payment_status FROM orders WHERE id=o3)<>'pending' THEN RAISE EXCEPTION 'pending refund marked complete'; END IF;
 UPDATE product_variants SET stock_quantity=5,is_available=true WHERE sku='S1';
 r:=settle_razorpay_payment(o3,'synthetic_payment_3',10000);
 IF r->>'refund_status'<>'pending' OR (SELECT status FROM orders WHERE id=o3)<>'cancelled' THEN RAISE EXCEPTION 'retry reopened refunded order'; END IF;
 PERFORM record_payment_refund('synthetic_payment_3','synthetic_refund_3',10000,'processed');
 PERFORM record_payment_refund('synthetic_payment_3','synthetic_refund_3',10000,'pending');
 IF (SELECT payment_status FROM orders WHERE id=o3)<>'refunded' OR
 (SELECT status FROM payment_refund_intents WHERE payment_id='synthetic_payment_3')<>'processed' THEN RAISE EXCEPTION 'refund final state mismatch'; END IF;
END $$;
\echo Payment settlement and refund state tests passed
