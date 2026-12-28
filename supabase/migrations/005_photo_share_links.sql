begin;

-- A link with a photo opens only that photo. Null = the whole album, like all links until now.
-- No foreign key, because photos belong to the photo service.
alter table albums.share_links add column photo_id uuid;

-- Signed-in people who opened a link, so that the owner is told once per person.
-- share_links.first_opened_at does the same for visitors without an account.
create table albums.link_visitors (
  share_id uuid not null references albums.share_links (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  opened_at timestamptz not null default now(),
  primary key (share_id, user_id)
);
alter table albums.link_visitors enable row level security;
grant select, insert, update, delete on albums.link_visitors to service_role;

commit;
