-- 0054: restore the order-status guard already present in the verified live database.
-- Migration-only rebuild previously omitted this definition. No live run needed.
BEGIN;

CREATE OR REPLACE FUNCTION public.orders_status_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
  v_old integer;
  v_new integer;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if current_user in ('postgres', 'supabase_admin') then
    return new; -- manual fix from the SQL Editor
  end if;

  if old.status in ('cancelled', 'delivered') then
    raise exception 'This order is already % and can no longer be changed', old.status;
  end if;

  if new.status = 'cancelled' then
    if old.status = 'shipped' then
      raise exception 'A shipped order cannot be cancelled';
    end if;
    return new;
  end if;

  v_old := array_position(array['pending', 'confirmed', 'processing', 'shipped', 'delivered'], old.status);
  v_new := array_position(array['pending', 'confirmed', 'processing', 'shipped', 'delivered'], new.status);
  if v_new is null or v_old is null or v_new <= v_old then
    raise exception 'Order status cannot go back from % to %', old.status, new.status;
  end if;

  if new.status in ('shipped', 'delivered') and new.payment_method <> 'cod' and new.payment_status <> 'paid' then
    raise exception 'Payment is not confirmed yet';
  end if;

  return new;
end;
$function$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.orders'::regclass
      AND tgname = 'trg_orders_status_guard'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_orders_status_guard
      BEFORE UPDATE OF status ON public.orders
      FOR EACH ROW EXECUTE FUNCTION public.orders_status_guard();
  END IF;
END $$;

COMMIT;
