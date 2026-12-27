-- Private buckets. Files are only reachable through short-lived signed URLs.
insert into storage.buckets (id, name, public)
values ('originals', 'originals', false), ('thumbnails', 'thumbnails', false)
on conflict (id) do nothing;
