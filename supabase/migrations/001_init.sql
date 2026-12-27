create schema if not exists extensions;
create extension if not exists vector with schema extensions;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  role text not null default 'owner' check (role in ('owner', 'admin'))
);

create table public.albums (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  category text not null check (category in ('exhibition', 'wedding', 'friends', 'individual', 'group')),
  visibility text not null default 'private' check (visibility in ('private', 'public')),
  face_grouping boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  album_id uuid not null references public.albums (id) on delete cascade,
  original_path text not null,
  thumb_path text,
  preview_path text,
  status text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
  bytes bigint not null check (bytes >= 0),
  created_at timestamptz not null default now()
);

create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  album_id uuid not null references public.albums (id) on delete cascade,
  token text not null unique,
  expires_at timestamptz,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.photos (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  message text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.usage_events (
  id bigint generated always as identity primary key,
  album_id uuid not null references public.albums (id) on delete cascade,
  kind text not null check (kind in ('view', 'download')),
  created_at timestamptz not null default now()
);

create table public.faces (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.photos (id) on delete cascade,
  album_id uuid not null references public.albums (id) on delete cascade,
  embedding extensions.vector(512) not null
);

create index on public.albums (owner_id);
create index on public.photos (album_id);
create index on public.comments (photo_id);
create index on public.notifications (user_id, created_at desc);
create index on public.usage_events (album_id, created_at);
create index on public.faces (album_id);

-- Create a profile for every new account.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), 'User'));
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- The browser only uses Supabase for login. All data goes through the API,
-- which uses the secret key. RLS is the second wall: with the publishable key a
-- user can read only their own rows and can write nothing.
alter table public.profiles enable row level security;
alter table public.albums enable row level security;
alter table public.photos enable row level security;
alter table public.share_links enable row level security;
alter table public.comments enable row level security;
alter table public.notifications enable row level security;
alter table public.usage_events enable row level security;
alter table public.faces enable row level security;

create policy "own profile" on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy "own albums" on public.albums for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "photos in own albums" on public.photos for select to authenticated
  using (exists (select 1 from public.albums a where a.id = album_id and a.owner_id = (select auth.uid())));
create policy "own notifications" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));

-- Supabase no longer grants Data API access to new tables automatically.
grant usage on schema public to service_role, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select on public.profiles, public.albums, public.photos, public.notifications to authenticated;
