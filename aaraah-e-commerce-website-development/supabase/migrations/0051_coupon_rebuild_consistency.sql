-- 0051: reconcile migration-only rebuild with the verified live coupon schema.
-- Live schema was checked: percent/flat, positive discount, and correct RPC grants.
-- No live execution is needed for a database already matching those checks.
-- On a rebuild from 0032, preserve coupon records while normalizing the legacy
-- fixed value to flat. All changes are transactional.
begin;

alter table public.coupons
  drop constraint if exists coupons_discount_type_check;

update public.coupons set discount_type = 'flat'
where discount_type = 'fixed';

alter table public.coupons
  add constraint coupons_discount_type_check
  check (discount_type in ('percent', 'flat'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.coupons'::regclass
      and conname = 'coupons_discount_value_check'
  ) then
    alter table public.coupons
      add constraint coupons_discount_value_check check (discount_value > 0);
  end if;
end $$;

revoke all on function public.compute_coupon(text, uuid, numeric)
  from public, anon, authenticated;
grant execute on function public.compute_coupon(text, uuid, numeric)
  to service_role;

revoke all on function public.preview_coupon(text, numeric)
  from public, anon;
grant execute on function public.preview_coupon(text, numeric)
  to authenticated, service_role;

commit;
