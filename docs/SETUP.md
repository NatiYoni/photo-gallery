# Setup

Requirements: Git, Node.js 22, Docker with Docker Compose, and a Supabase account. Python 3.11 is only needed to run the face service or its tests without Docker.

## 1. Install

```bash
npm ci
cp .env.example .env
```

All settings are read from the `.env` file in the repository root.

## 2. Supabase

1. Create a project at https://supabase.com.
2. **Settings > API Keys:** enter the project URL, the publishable key and a secret key in `.env`. The secret key is for the server only and must not be committed.
3. **SQL Editor:** run the files in `supabase/migrations` in order:

   | File | Content |
   |---|---|
   | `001_init.sql` | Tables, row level security |
   | `002_storage.sql` | Private buckets `originals` and `thumbnails` |
   | `003_share_first_opened.sql` | Tracks the first use of a share link |
   | `004_service_schemas.sql` | One schema per service |
   | `005_photo_share_links.sql` | Links to one photo, visitors of a link |
   | `006_photo_reactions.sql` | Likes and dislikes, numbers per photo |

   In an existing project, run only the files that have not been applied yet.
4. **Data API settings:** add `albums`, `photos`, `notifications` and `reports` to **Exposed schemas**. The services cannot reach their tables without this setting.
5. **Authentication > URL Configuration:** set the Site URL to `http://localhost:5173` and add `http://localhost:5173/reset-password` to the redirect URLs.

`004_service_schemas.sql` keeps existing data. Services built before this migration do not work with the new schemas, so rebuild the containers when applying it.

### First administrator

Create an account in the application, then run this statement in the SQL Editor. The user must sign in again. Further administrators can be appointed on the Admin page.

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}') || '{"role": "admin"}'
where email = 'user@example.com';
```

## 3. Run

```bash
docker compose up --build
```

The application is available at http://localhost:5173.

For development without application containers:

```bash
docker run -d -p 6379:6379 redis:7-alpine
npm run dev
```

The gateway uses port 3000 and the services use ports 3001 to 3004. A single service is started with, for example, `npm run dev:albums`.

The face service is only required for albums with face grouping. `FACE_SERVICE_TOKEN` must match the value in `.env`:

```bash
cd apps/face
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
FACE_SERVICE_TOKEN=change-me uvicorn main:app --port 8000
```

## 4. Test

```bash
npm run typecheck
npm test
npm run test:e2e    # requires Redis on port 6379
npm run build
npm run smoke       # requires a running gallery and the keys in .env
```

`smoke` creates three test accounts and one album in the Supabase project and deletes them at the end.

Face service tests, which do not need the model:

```bash
cd apps/face
pip install -r requirements-test.txt
python -m pytest
```

## 5. Put it online

The backend runs on Render and the web app on Vercel, both on free plans. The gateway, the four services and the image worker share one container there (`deploy/start.ts`), because the free plan offers one small container.

1. **Render:** create a Blueprint from this repository. It reads `render.yaml` and asks for `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `WEB_ORIGIN` (the Vercel address, without a slash at the end).
2. **Vercel:** import this repository and set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `API_URL` (the Render address). They are built into the web app, so redeploy after changing them. Never enter the secret key here.
3. **Supabase, Authentication > URL Configuration:** set the Site URL to the Vercel address and add `<Vercel address>/reset-password` to the redirect URLs.

Limits of the free setup: the backend sleeps after 15 minutes without visitors and needs about a minute to wake up, and face grouping is not available.
