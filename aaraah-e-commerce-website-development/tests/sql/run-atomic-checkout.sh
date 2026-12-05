#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?Set disposable database URL}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/atomic-checkout.sql
# Two independent customers compete for one remaining synthetic unit.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE product_variants SET stock_quantity=1,is_available=true WHERE sku='S1';"
set +e
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT reserve_checkout_order('10000000-0000-0000-0000-000000000002',test_payload('40000000-0000-0000-0000-000000000001',1,'TEST'));" > /tmp/arh-checkout-a.log 2>&1 &
a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT reserve_checkout_order('10000000-0000-0000-0000-000000000003',test_payload('40000000-0000-0000-0000-000000000001',1,'TEST'));" > /tmp/arh-checkout-b.log 2>&1 &
b=$!
wait "$a"; ra=$?
wait "$b"; rb=$?
set -e
cat /tmp/arh-checkout-a.log /tmp/arh-checkout-b.log
if [[ "$ra" == 0 && "$rb" != 0 ]] || [[ "$rb" == 0 && "$ra" != 0 ]]; then :; else exit 1; fi
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF (SELECT stock_quantity FROM product_variants WHERE sku='S1') <> 0 OR (SELECT count(*) FROM orders WHERE user_id IN ('10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000003')) <> 1 THEN RAISE EXCEPTION 'Concurrent reservation mismatch'; END IF; END \$\$;"
echo "Concurrent reservation passed"

# Compete for a one-use coupon on different variants, so stock locking alone
# cannot account for the single winner.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE orders SET status='cancelled',cancel_reason='test' WHERE status='pending'; UPDATE product_variants SET stock_quantity=5,is_available=true WHERE sku IN ('S1','S3'); INSERT INTO coupons(code,discount_type,discount_value,usage_limit,per_user_limit) VALUES ('RACE','flat',5,1,1);"
set +e
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT reserve_checkout_order('10000000-0000-0000-0000-000000000002',test_payload('40000000-0000-0000-0000-000000000001',1,'RACE'));" > /tmp/arh-coupon-a.log 2>&1 &
a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT reserve_checkout_order('10000000-0000-0000-0000-000000000003',test_payload('40000000-0000-0000-0000-000000000003',1,'RACE'));" > /tmp/arh-coupon-b.log 2>&1 &
b=$!
wait "$a"; ra=$?
wait "$b"; rb=$?
set -e
cat /tmp/arh-coupon-a.log /tmp/arh-coupon-b.log
if [[ "$ra" == 0 && "$rb" != 0 ]] || [[ "$rb" == 0 && "$ra" != 0 ]]; then :; else exit 1; fi
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF (SELECT count(*) FROM orders WHERE coupon_code='RACE' AND status='pending') <> 1
    OR (SELECT count(*) FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE c.code='RACE') <> 1
    OR (SELECT sum(stock_quantity) FROM product_variants WHERE sku IN ('S1','S3')) <> 9
  THEN RAISE EXCEPTION 'Concurrent coupon reservation mismatch'; END IF;
END $$;
SQL
echo "Independent concurrent coupon reservation passed"

# Same user, two different requests in parallel: one reservation, one preparing response.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE orders SET status='cancelled',cancel_reason='test' WHERE status='pending'; UPDATE product_variants SET stock_quantity=5,is_available=true WHERE sku IN ('S1','S3');"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT reserve_checkout_order('10000000-0000-0000-0000-000000000003',test_payload('40000000-0000-0000-0000-000000000001',1))->>'state';" > /tmp/arh-user-a.log 2>&1 &
a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT reserve_checkout_order('10000000-0000-0000-0000-000000000003',test_payload('40000000-0000-0000-0000-000000000003',1))->>'state';" > /tmp/arh-user-b.log 2>&1 &
b=$!
wait "$a"
wait "$b"
cat /tmp/arh-user-a.log /tmp/arh-user-b.log
[[ "$(cat /tmp/arh-user-a.log /tmp/arh-user-b.log | sort | tr '\n' ' ')" == "created preparing " ]]
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF (SELECT count(*) FROM orders WHERE user_id='10000000-0000-0000-0000-000000000003' AND status='pending') <> 1
    OR (SELECT sum(stock_quantity) FROM product_variants WHERE sku IN ('S1','S3')) <> 9
  THEN RAISE EXCEPTION 'Same-user reservation mismatch'; END IF;
END $$;
SQL
echo "Concurrent same-user checkout passed"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/payment-settlement.sql

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/catalogue-ordering.sql

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/consistent-backup.sql
