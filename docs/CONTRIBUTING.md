# Contributing

Setup is described in [SETUP.md](SETUP.md), component responsibilities in [TEAM_GUIDE.md](TEAM_GUIDE.md).

## Naming

Each change consists of one issue, one branch and one pull request.

| Item | Format | Example |
|---|---|---|
| Key | `PG-<issue number>` | `PG-12` |
| Branch | `PG-<n>-<slug>` | `PG-12-album-description` |
| Commit and pull request title | `PG-<n> type(scope): outcome` | `PG-12 feat(albums): owners can describe an album` |

- **Type:** `feat`, `fix`, `test`, `docs` or `chore`
- **Scope:** the affected part, such as `auth`, `albums`, `photos`, `worker`, `notifications`, `reports`, `gateway` or `web`
- **Outcome:** the result for the user, not the edited files

## Pull requests

- Changes reach `main` only through pull requests.
- The description states the reason, the change and how it was verified.
- A pull request is merged with **Squash and merge** after the checks pass and one team member approves.

GitHub Actions runs the type check, unit tests, end-to-end test, web build and face service tests. Run the first two locally before pushing:

```bash
npm run typecheck
npm test
```

## Requirements

- Bug fixes include a test that fails without the fix.
- New or changed routes and events are documented in `docs/openapi.yaml` or `docs/asyncapi.yaml`. `tests/contract.test.ts` checks this.
- Input validation and access checks are done on the server.
- A service accesses only its own database schema and uses `AlbumsApi` or `PhotosApi` for other data. `supabase/test/schemas.test.ts` checks this.
- Database changes are added as a new migration file. Existing migrations are not edited.

## Guaranteed behaviour

| Behaviour | Test |
|---|---|
| An event is retried if its notification cannot be saved | `apps/notifications/test/events.test.ts` |
| An upload is undone if the photo cannot be queued | `apps/photos/test/photos.test.ts` |
| Events are stored and sent later if the queue is down | `packages/server/test/events.test.ts` |
| A photo that cannot be processed is marked as failed and its owner is notified | `tests/photo-flow.e2e.ts` |
| Migrations keep existing data | `supabase/test/schemas.test.ts` |

## Data

Only sample or licensed photos are used. The `.env` file must not be committed.
