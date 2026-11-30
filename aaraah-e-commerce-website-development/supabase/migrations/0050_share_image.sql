-- 0050: Share image (WhatsApp / Facebook / Google par link share karne par dikhne wali photo).
-- Admin -> Home Editor -> Social Links me upload hoti hai. Khali = logo dikhta hai.
-- Supabase -> SQL Editor -> New query -> paste -> Run.
-- Pehle ye SQL chalao, phir website ka zip upload karo.
alter table public.site_settings add column if not exists og_image_url text;

select og_image_url from public.site_settings where id = true;
