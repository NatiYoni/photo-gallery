# Photo Gallery

A component-based web application for collecting, organising and sharing photo albums of exhibitions, weddings, friends, individuals and groups. Developed for Software Component Design (SWEG5107), project P11.

## Features

- E-mail and password accounts with password reset, and owner and admin roles
- Albums with categories, public or private visibility, search, filtering and sorting
- Drag-and-drop upload of JPEG, PNG and WebP files up to 15 MB
- Background processing into thumbnails and previews, with location metadata removed and failed photos retried on request
- Lightbox with keyboard navigation, downloads and comments that authors can edit or delete
- Likes and dislikes on photos in public albums
- Share links to an album or one photo, with expiry, revocation and QR codes
- Live in-app notifications with an unread count, and optional e-mail
- Optional face grouping, off by default
- Reports on views, downloads, likes, comments and storage, with date and category filters and PDF and Excel export
- Administration of users, roles and albums
- Responsive layout that respects reduced-motion settings

## System architecture

```mermaid
flowchart LR
  B[Web app<br/>React] -- REST, Socket.IO --> G[Gateway<br/>Fastify]
  G --> A[Album service]
  G --> P[Photo service<br/>upload, comments, face groups]
  G --> N[Notification service]
  G --> T[Report service<br/>reports, admin]
  A <-- internal REST --> P
  T -- internal REST --> A
  T -- internal REST --> P
  P -- photo-process --> W[Image worker<br/>sharp]
  W -- internal REST --> A
  W -- POST /detect --> F[Face service<br/>InsightFace]
  A & P & W -- gallery.events --> N
  A & P -- gallery.usage --> T
  B -- sign in --> AU[Supabase Auth]
  A --> DA[(schema albums)]
  P & W --> DP[(schema photos<br/>and file storage)]
  N --> DN[(schema notifications)]
  T --> DT[(schema reports)]
```

Every box outside Supabase runs in its own container. The queues `photo-process`, `gallery.events` and `gallery.usage` are stored in a Redis container. Each service also verifies access tokens with Supabase Auth.

**Data ownership:** each service reads and writes only its own database schema. It requests other data through the internal REST interfaces.

**Upload flow:** the photo service validates and stores the original, queues a job and responds. The worker creates the derived images, calls the face service if face grouping is on, and publishes an event. The notification service stores a notification and sends it to the owner.

**Composition styles:** REST is used when the caller needs the result. Queues are used for photo processing, notifications and usage statistics.

| Component | Responsibility | Provided interface |
|---|---|---|
| Web app | User interface | Browser |
| Gateway | Routing, CORS, rate limit | REST, Socket.IO |
| Album service | Albums, share links, QR codes | REST, internal `AlbumsApi` |
| Photo service | Upload, download, comments, face groups | REST, internal `PhotosApi` |
| Notification service | Notifications, live updates, e-mail | REST, Socket.IO, `gallery.events` queue |
| Report service | Reports, export, administration | REST, `gallery.usage` queue |
| Image worker | Thumbnails, previews, face data | `photo-process` queue |
| Face service | Face detection and embeddings | `POST /detect` |

## Documentation

| Document | Content |
|---|---|
| [`docs/Photo-Gallery-Report.pdf`](docs/Photo-Gallery-Report.pdf) ([Word](docs/Photo-Gallery-Report.docx)) | Project report |
| [`docs/Photo-Gallery-Presentation.pdf`](docs/Photo-Gallery-Presentation.pdf) | Presentation slides |
| [`docs/SETUP.md`](docs/SETUP.md) | Installation, database setup, running and testing |
| [`docs/DESIGN_CHOICES.md`](docs/DESIGN_CHOICES.md) | Design decisions, their reasons and costs |
| [`docs/openapi.yaml`](docs/openapi.yaml), [`docs/asyncapi.yaml`](docs/asyncapi.yaml) | REST and event contracts |
| [`docs/components.puml`](docs/components.puml), [`docs/components.png`](docs/components.png) | UML component diagram |
| [`docs/TEAM_GUIDE.md`](docs/TEAM_GUIDE.md) | Component responsibilities and definition of done |
| [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) | Branches, pull requests and test requirements |
| [`docs/BUG_FIXES.md`](docs/BUG_FIXES.md) | Defects found, their causes and solutions |

## Folder structure

```
.
├── apps
│   ├── web            React single-page application
│   ├── gateway        Public entry point
│   ├── albums         Album service
│   ├── photos         Photo service
│   ├── notifications  Notification service
│   ├── reports        Report service
│   ├── worker         Image worker
│   └── face           Face service (Python)
├── packages
│   ├── shared         Types, validation, access rules, event contracts
│   └── server         Authentication, error handling, service clients, connections
├── tests              Contract, end-to-end and smoke tests
├── supabase
│   ├── migrations     Database schemas, policies, storage buckets
│   └── test           Migration and data ownership tests
├── docs               Contracts, diagram and documentation
├── .github            Continuous integration, pull request template
└── docker-compose.yml
```

## Technology

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, React Router, Tailwind CSS 4, Radix UI, Motion |
| State and data | Zustand, TanStack Query |
| Backend | Node.js 22, Fastify, Zod |
| Data | Supabase (PostgreSQL, Auth, Storage, pgvector) |
| Processing | BullMQ, Redis, sharp |
| Face grouping | Python, FastAPI, InsightFace |
| Messaging | Socket.IO, Nodemailer |
| Reports and sharing | ExcelJS, PDFKit, qrcode |
| Development | Docker Compose, GitHub Actions, Vitest, PGlite, OpenAPI, AsyncAPI, PlantUML |

## Getting started

Prepare the Supabase project as described in [`docs/SETUP.md`](docs/SETUP.md), then run:

```bash
cp .env.example .env        # enter the Supabase URL and keys
docker compose up --build   # http://localhost:5173
```

## Testing

```bash
npm run typecheck
npm test
npm run test:e2e   # requires Redis on port 6379
npm run build
npm run smoke      # requires a running gallery and the Supabase keys in .env
```

- `npm test` covers access rules, service routes, event handling, API and event contracts, image processing, report export, the database migrations and data ownership.
- `test:e2e` runs the gateway, the four services and the worker together with a real Redis. Supabase and the face service are replaced by local substitutes.
- `smoke` checks a running gallery with its real Supabase project.
- The face service has its own tests in `apps/face`, see [`docs/SETUP.md`](docs/SETUP.md).

## Security

- Every protected route verifies the access token. Album access is decided by one shared rule.
- Private albums return "not found" to users without access.
- Roles are stored in app metadata, which users cannot change.
- Browsers cannot read the database tables. Row level security is enabled on all of them.
- Storage buckets are private, and files are served through short-lived signed URLs.
- Uploads are limited in size and checked by their actual content.
- Internal routes require a service token and are not forwarded by the gateway.

## Deployment

`docker-compose.yml` starts nine containers. Only `web` and `gateway` publish ports. A public deployment additionally requires:

1. A reverse proxy with HTTPS
2. `WEB_ORIGIN` and `API_URL` set to the public addresses
3. E-mail confirmation and backups enabled in Supabase

For free hosting on Render and Vercel, see part 5 of [`docs/SETUP.md`](docs/SETUP.md).

## Limitations

- The schemas share one Supabase project and one secret key. Data ownership is enforced by code and tests, not by database permissions.
- Reports are updated through a queue and can be slightly behind.
- An event can be processed twice if a service stops while handling it, which can produce a duplicate notification.
- If a service stops between saving a change and publishing its event, that notification is not sent.
- A photo uploaded while its album is being deleted can remain in storage.
- E-mail notifications are sent only if `SMTP_URL` is set.
- Payment, which is optional for P11, is not included.

## Licensing note

The pretrained InsightFace models are licensed for non-commercial research only and must be replaced before commercial use.
