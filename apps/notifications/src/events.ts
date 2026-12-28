import { Worker, type ConnectionOptions } from 'bullmq';
import { EVENTS_QUEUE, galleryEvent, type GalleryEvent, type Notification } from '@gallery/shared';
import { must, type Deps } from '@gallery/server';

export interface NotificationDeps extends Deps {
  push: (userId: string, notification: Notification) => void;
  sendMail: (to: string, subject: string, text: string) => Promise<void>;
}

/** The message for the album owner, or null if the event needs no notification. */
export function messageFor(event: GalleryEvent): string | null {
  // Owners are not notified about their own actions.
  if ('actorId' in event && event.actorId === event.ownerId) return null;
  switch (event.type) {
    case 'photo.processed':
      return 'Your photo is ready';
    case 'photo.failed':
      return 'A photo could not be processed';
    case 'comment.created':
      return `New comment in "${event.albumTitle}"`;
    case 'share.created':
      return `An admin created a share link for "${event.albumTitle}"`;
    case 'share.opened':
      return `${event.visitorName ?? 'Someone'} opened your share link for "${event.albumTitle}"`;
  }
}

/** Saves and pushes the notification for one event. BullMQ retries the event when this throws. */
export async function handleEvent(deps: NotificationDeps, payload: unknown): Promise<void> {
  const event = galleryEvent.parse(payload);
  const message = messageFor(event);
  if (message === null) return;

  const row = must(
    await deps.db.from('notifications').insert({ user_id: event.ownerId, type: event.type, message }).select().single(),
  ) as Notification;
  deps.push(event.ownerId, row);
  // E-mail errors are only logged. Throwing would retry the event and save the notification twice.
  try {
    const { data } = await deps.db.auth.admin.getUserById(event.ownerId);
    if (data.user?.email) await deps.sendMail(data.user.email, 'Gallery update', message);
  } catch (error) {
    console.error(error);
  }
}

export function consumeEvents(deps: NotificationDeps, connection: ConnectionOptions, prefix?: string) {
  const consumer = new Worker(EVENTS_QUEUE, (job) => handleEvent(deps, job.data), {
    connection,
    ...(prefix ? { prefix } : {}),
  });
  consumer.on('failed', (_job, error) => console.error(error));
  consumer.on('error', (error) => console.error(error));
  return consumer;
}
