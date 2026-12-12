alter table public.site_settings
  add column if not exists desktop_header_layout text not null default 'two-row'
    check (desktop_header_layout in ('two-row', 'centered', 'search-first')),
  add column if not exists mobile_header_layout text not null default 'two-row'
    check (mobile_header_layout in ('two-row', 'centered', 'search-first'));
