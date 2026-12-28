begin;

-- One like or dislike per person and photo.
create table photos.reactions (
  photo_id uuid not null references photos.photos (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  value text not null check (value in ('like', 'dislike')),
  created_at timestamptz not null default now(),
  primary key (photo_id, user_id)
);
alter table photos.reactions enable row level security;

-- Every photo with its counts, for the reports.
create view photos.photo_numbers with (security_invoker = true) as
select
  p.id,
  p.album_id,
  p.thumb_path,
  p.bytes,
  p.created_at,
  (select count(*) from photos.reactions r where r.photo_id = p.id and r.value = 'like')::int as likes,
  (select count(*) from photos.reactions r where r.photo_id = p.id and r.value = 'dislike')::int as dislikes,
  (select count(*) from photos.comments c where c.photo_id = p.id)::int as comments
from photos.photos p;

grant select, insert, update, delete on photos.reactions to service_role;
grant select on photos.photo_numbers to service_role;

commit;
