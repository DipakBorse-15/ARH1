-- Retire the bulk operation. Individual order management remains available.
drop function if exists public.admin_reset_orders(text);
