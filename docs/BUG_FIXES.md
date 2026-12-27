# Bug fixes

Defects found during development, with their cause and solution. Regression tests are in the `test` folder of each service.

## 1. Incorrect numbers in reports

**Cause:** Supabase returns at most 1000 rows per request, so larger albums were counted incompletely. A failed count was treated as zero.

**Solution:** `allRows` in `packages/server/src/context.ts` reads all pages of a query. A failed count now returns an error. The photo list and album deletion had the same limit and also use `allRows`.

## 2. Inconsistent usage counting

**Cause:** views by the owner were ignored, but downloads by the owner were counted.

**Solution:** both routes use `reportUsage` in `packages/server/src/context.ts`, which ignores activity of owners in their own albums. Downloads recorded before the fix remain in the database.

## 3. Photos remaining in "Processing"

**Cause:** if a photo was saved but its job could not be queued, no worker processed it. While Redis was down, the request also waited without a response.

**Solution:**

- The queue connection fails immediately when Redis is down (`producerRedis` in `packages/server/src/runtime.ts`).
- The upload is then undone and the user receives a 503 response with an explanation.
- The photo service regularly queues photos again that are still processing after one minute (`requeueStuck` in `apps/photos/src/photos.ts`).
- Owners can retry a failed photo.

## 4. Lost events

**Cause:** events were sent with Redis publish/subscribe, which discards messages without an active receiver.

**Solution:** events are sent through a BullMQ queue and retried up to ten times. If Redis is down, comment and share events are stored in the database and sent later (`keepWhenQueueIsDown` in `packages/server/src/runtime.ts`). E-mail errors no longer cause a retry, because this would save the notification twice.

## 5. Share notifications without information

**Cause:** the user who created a share link was notified about creating it.

**Solution:** the album owner is notified when a link is opened for the first time, or when an administrator creates a link for the album. The column `first_opened_at` is set with a conditional update, so simultaneous visits produce one notification.

## 6. Albums could not be edited

**Cause:** the API supported changes to an album, but the user interface did not. The category could not be changed at all.

**Solution:** the "Edit album" dialog changes the title, category, visibility and face grouping. If stored face data cannot be deleted when face grouping is turned off, the setting is restored and an error is returned. The dialog itself is checked manually; the API is covered by tests.
