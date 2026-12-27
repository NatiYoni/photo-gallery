# Team guide

## Component responsibilities

| Area | Provides | Requires | Main folders |
|---|---|---|---|
| Authentication and gateway | Sign-in, roles, public entry point | Supabase Auth | `apps/gateway`, `packages/server`, `apps/web/src/features/auth` |
| Upload and image processing | Photo routes, `photo.processed` and `photo.failed` events | Album service, Storage, Redis | `apps/photos`, `apps/worker` |
| Albums and sharing | Album and share link routes, QR codes | Photo service, Redis | `apps/albums`, `apps/web/src/features/albums` |
| Comments and notifications | Comment routes, live notifications, e-mail | Queue `gallery.events` | `apps/photos/src/comments.ts`, `apps/notifications` |
| Reports and face grouping | Usage reports, PDF and Excel export, face groups | Queue `gallery.usage`, album and photo services | `apps/reports`, `apps/photos/src/faces.ts`, `apps/face` |
| Administration and tests | User, role and album management, system tests | Supabase Auth, album service | `apps/reports/src/admin.ts`, `apps/web/src/features/admin`, `tests` |

The reasons for this structure are described in [DESIGN_CHOICES.md](DESIGN_CHOICES.md).

## Workflow

Changes follow the branch, naming and review rules in [CONTRIBUTING.md](CONTRIBUTING.md).

## Definition of done

- The contract is updated, and input and access are checked on the server.
- The user interface handles loading, empty and error states.
- Unit tests cover the change. Interaction between components is covered by a contract or end-to-end test.
- Type check, tests and build pass.

## User interface guidelines

- Photos are the main visual element, with a neutral background and one accent colour.
- Shared components are defined in `apps/web/src/components/ui`.
- Animations are short and respect `prefers-reduced-motion`.

## Data

Only public, synthetic or licensed sample images are used, in particular for face grouping.
