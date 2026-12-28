# Design choices

## 1. Component structure

Each component runs in its own container.

| Container | Responsibility | Folder |
|---|---|---|
| `web` | User interface | `apps/web` |
| `gateway` | Public entry point, routing | `apps/gateway` |
| `albums` | Albums, share links, QR codes | `apps/albums` |
| `photos` | Upload, download, comments, face groups | `apps/photos` |
| `notifications` | Notifications, live updates, e-mail | `apps/notifications` |
| `reports` | Reports, export, administration | `apps/reports` |
| `worker` | Thumbnails, previews, face data | `apps/worker` |
| `face` | Face detection | `apps/face` |
| `redis` | Queues | Official image |

**Reason:** components can be changed, restarted and fail independently. When the report service is stopped, albums remain available and only the report and admin pages return an error.

**Granularity:** a component is split only where the responsibility differs.

- Comments, likes and face groups are part of the photo service, because they belong to photos and use the same access check.
- Administration is part of the report service, because both cover the whole gallery.
- The image worker belongs to the photo component. It runs separately, because image processing is CPU intensive, but uses the same schema.

**Gateway:** the browser needs one address, and CORS, rate limiting and security headers are configured once. The gateway does not authorize requests. Every service verifies the access token itself, so a routing error cannot expose a private album.

**Shared code:** `packages/shared` contains types, validation, the access rules and the event contracts. `packages/server` contains authentication, error handling, the service clients and the connections. `apps/service.Dockerfile` builds one image per Node service.

## 2. Data ownership

Each service owns one database schema and does not access the others.

| Schema | Tables | Used by |
|---|---|---|
| `albums` | `albums`, `share_links`, `link_visitors`, `pending_events` | Album service |
| `photos` | `photos`, `comments`, `reactions`, `faces`, `pending_events`, view `photo_numbers` | Photo service, image worker |
| `notifications` | `notifications` | Notification service |
| `reports` | `usage_events` | Report service |

User names and roles are stored in Supabase Auth, which every service already uses to verify access tokens.

**Reason:** with shared tables, a change to one table can affect every service. With separate schemas, a service can change its tables as long as its interface stays the same.

**Access to other data:** `packages/server/src/services.ts` defines two internal interfaces.

- `AlbumsApi` (album service): find an album with its share link, list albums.
- `PhotosApi` (photo service): album covers, photo totals, deletion of an album's photos or face data.

Internal requests carry a token derived from the server secret. The gateway does not forward `/internal`.

**Duplicated values:** `photos.owner_id` and `comments.author_name` are copies that avoid a request for every photo or comment. Albums do not change owner, and a comment keeps the name under which it was written.

**Costs:**

- Requests that need data from two services take an additional HTTP call.
- The album and photo services depend on each other. Albums are listed without covers when the photo service is unavailable, but deleting an album requires both.
- There are no foreign keys between services. The album service therefore deletes the photos through the photo service before it deletes the album. A photo uploaded at the same moment can remain.

**Alternatives:** one database per service gives stronger isolation, but needs a separate Supabase project or database server for each. Schemas in one project provide the same ownership rules with less operational work.

**Limit:** all services use the same secret key, which can technically open every schema. The separation is enforced by `connectDb`, which opens a single schema, and by `supabase/test/schemas.test.ts`.

## 3. Communication between components

| Style | Used for | Reason |
|---|---|---|
| REST | Requests from the browser, data from another service | The caller needs the result |
| Queue `photo-process` | Image processing | The upload does not wait for processing |
| Queue `gallery.events` | Notifications | The sender does not depend on the receiver |
| Queue `gallery.usage` | Views, downloads, deleted albums | Statistics do not delay the request |
| Socket.IO | Live notifications | The server contacts the browser |

Events state what happened, for example `comment.created`. The notification service decides who is notified (`messageFor` in `apps/notifications/src/events.ts`), so the photo service contains no notification rules.

**Queues instead of publish/subscribe:** a queue keeps events until they are handled, so events are not lost while a consumer is stopped. BullMQ delivers each job to one consumer, which is why the notification and report services have separate queues.

**Failure handling:**

| Failure | Behaviour |
|---|---|
| Consumer is stopped | Events remain in the queue |
| Redis is unavailable during a comment or share | The event is stored in `pending_events` and sent later |
| Redis is unavailable during an upload | The upload is undone and the user is informed |
| A photo has no job | The photo service queues photos again that are still processing after one minute |
| Processing fails | After three attempts the photo is marked as failed. The owner is notified and can retry |

**Limits:** an event can be handled twice if a service stops between processing and confirmation. An event is lost if a service stops between saving a change and publishing. A transactional outbox would close the second gap, but would send every event through the database.

## 4. Access control

- One shared function decides who can view an album: the owner, administrators, visitors of public albums and holders of a valid share link.
- A share link opens an album or one photo. A link to one photo gives no access to the rest of the album. Links to a private album last 1 day at most.
- The owner sees the name of a signed-in person who opens a link, and that person is told so on the page. Guests stay anonymous.
- Signed-in people can like or dislike photos in public albums, once per photo.
- Requests without access receive 404 instead of 403, so the existence of a private album is not revealed.
- Roles are stored in app metadata, which users cannot edit.
- Administrators can open, change and delete all albums. They cannot change their own role, so the last administrator cannot remove their own access.
- The first administrator is appointed with SQL, see [SETUP.md](SETUP.md).

## 5. Face grouping

Face grouping is optional and off by default, because face embeddings are biometric data. The owner confirms having permission from the people in the photos. Turning it off deletes the stored face data. An error in the face service does not affect photo processing.

## 6. Tests

| Test | Scope |
|---|---|
| Unit and route tests | Each service with substitutes for its dependencies |
| `supabase/test/schemas.test.ts` | Runs the migrations on a local PostgreSQL, checks that existing data is kept and that services use only their own schema |
| `tests/contract.test.ts` | Compares `openapi.yaml` and `asyncapi.yaml` with the routes and events in the code |
| `tests/photo-flow.e2e.ts` | Gateway, four services and worker with a real Redis |
| `apps/face/test_main.py` | Face service without the model |
| `npm run smoke` | A running gallery with its Supabase project |
