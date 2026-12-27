-- When someone other than the owner first opened the link. Null = not opened yet.
alter table public.share_links add column first_opened_at timestamptz;
