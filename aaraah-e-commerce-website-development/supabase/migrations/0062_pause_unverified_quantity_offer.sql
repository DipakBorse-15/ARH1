-- Pause the advertised quantity offer until checkout supports its terms.
-- Preserve the copy for the shop owner and leave other announcements active.
update public.site_settings set announcement_active = false
where announcement_active and announcement_text ~* 'buy[[:space:]]+2[[:space:],]+get[[:space:]]+1[[:space:]]+free';

update public.site_settings set announcement2_active = false
where announcement2_active and announcement2_text ~* 'buy[[:space:]]+2[[:space:],]+get[[:space:]]+1[[:space:]]+free';
