-- Every service gets its own schema and is the only one that reads or writes the tables in it.
-- Existing rows are moved, not copied, so nothing is lost. Either everything here happens or nothing.
--
--   albums         albums, share_links, pending_events
--   photos         photos, comments, faces, pending_events
--   notifications  notifications
--   reports        usage_events
--   auth           users with their name and role (Supabase Auth, replaces public.profiles)
--
-- After running this, add the four schemas to "Exposed schemas" in the Data API settings.
begin;

create schema albums;
create schema photos;
create schema notifications;
create schema reports;

-- 1. Names and roles move into Supabase Auth, which every service already asks who is signed in.
-- The role goes into app metadata: users can change their own user metadata, but never this.
update auth.users u
set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}') || jsonb_build_object('role', p.role),
    raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}') || jsonb_build_object('name', p.display_name)
from public.profiles p
where p.id = u.id;

-- 2. A service cannot look into another one's tables, so it keeps a copy of the little it needs.
-- Neither value changes later: albums do not change owner, and a comment keeps the name it was written under.
alter table public.photos add column owner_id uuid;
update public.photos p set owner_id = a.owner_id from public.albums a where a.id = p.album_id;
alter table public.photos alter column owner_id set not null;

alter table public.comments add column author_name text;
update public.comments c set author_name = p.display_name from public.profiles p where p.id = c.author_id;
alter table public.comments alter column author_name set not null;

-- 3. The browser never reads tables, only the services do. So the policies for signed-in users go.
-- Row level security stays on. Without a policy, only the secret key gets in.
drop policy "own profile" on public.profiles;
drop policy "own albums" on public.albums;
drop policy "photos in own albums" on public.photos;
drop policy "own notifications" on public.notifications;
revoke all on all tables in schema public from authenticated;

-- 4. No foreign keys between services. Users belong to Supabase Auth, so those point there now.
alter table public.photos drop constraint photos_album_id_fkey;
alter table public.faces drop constraint faces_album_id_fkey;
alter table public.usage_events drop constraint usage_events_album_id_fkey;
alter table public.albums
  drop constraint albums_owner_id_fkey,
  add constraint albums_owner_id_fkey foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.comments
  drop constraint comments_author_id_fkey,
  add constraint comments_author_id_fkey foreign key (author_id) references auth.users (id) on delete cascade;
alter table public.notifications
  drop constraint notifications_user_id_fkey,
  add constraint notifications_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade;

drop trigger on_auth_user_created on auth.users;
drop function public.handle_new_user();
drop table public.profiles;

-- 5. Move the tables. Their rows, indexes and permissions move with them.
alter table public.albums set schema albums;
alter table public.share_links set schema albums;
alter table public.photos set schema photos;
alter table public.comments set schema photos;
alter table public.faces set schema photos;
alter table public.notifications set schema notifications;
alter table public.usage_events set schema reports;

-- 6. Events that could not be queued because Redis was down. The service that saved one sends it later.
create table albums.pending_events (
  id bigint generated always as identity primary key,
  event jsonb not null,
  created_at timestamptz not null default now()
);
create table photos.pending_events (
  id bigint generated always as identity primary key,
  event jsonb not null,
  created_at timestamptz not null default now()
);
alter table albums.pending_events enable row level security;
alter table photos.pending_events enable row level security;

grant usage on schema albums, photos, notifications, reports to service_role;
grant select, insert, update, delete on all tables in schema albums, photos, notifications, reports to service_role;
grant usage, select on all sequences in schema albums, photos, notifications, reports to service_role;

commit;
