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
