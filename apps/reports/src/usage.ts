import { Worker, type ConnectionOptions } from 'bullmq';
import { USAGE_QUEUE, usageEvent } from '@gallery/shared';
import type { Deps } from '@gallery/server';

/** Stores one usage event. BullMQ retries the event when this throws. */
export async function handleUsage({ db }: Deps, payload: unknown): Promise<void> {
  const event = usageEvent.parse(payload);
  const { error } =
    event.type === 'album.deleted'
      ? await db.from('usage_events').delete().eq('album_id', event.albumId)
      : await db.from('usage_events').insert({
          album_id: event.albumId,
          kind: event.type === 'album.viewed' ? 'view' : 'download',
          created_at: event.at,
        });
  if (error) throw new Error(error.message);
}

export function consumeUsage(deps: Deps, connection: ConnectionOptions, prefix?: string) {
  const consumer = new Worker(USAGE_QUEUE, (job) => handleUsage(deps, job.data), {
    connection,
    ...(prefix ? { prefix } : {}),
  });
  consumer.on('failed', (_job, error) => console.error(error));
  consumer.on('error', (error) => console.error(error));
  return consumer;
}
