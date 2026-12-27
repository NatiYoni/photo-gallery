import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';
import { EVENTS_QUEUE, usageEvent, USAGE_QUEUE, type GalleryEvent, type UsageEvent } from '@gallery/shared';
import { must, type Publish } from './context';

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export type Schema = 'albums' | 'photos' | 'notifications' | 'reports';

/**
 * Opens one schema: the tables this service owns. For anything else it asks the other service.
 * Uses the secret key, which skips row-level security. So every route must check access itself.
 */
export function connectDb(schema: Schema) {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema },
  }) as unknown as SupabaseClient;
}

/** For reading a queue: waits patiently until Redis is back. */
export const consumerRedis = (url: string) => new Redis(url, { maxRetriesPerRequest: null });

/**
 * For adding to a queue while a user waits for the answer: fails at once when Redis is down.
 * Otherwise the request would hang silently until Redis is back.
 */
export const producerRedis = (url: string) => new Redis(url, { maxRetriesPerRequest: null, enableOfflineQueue: false });

const EVENT_OPTIONS: JobsOptions = {
  attempts: 10,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: true,
  removeOnFail: 1000,
};

/**
 * Sends each event to the queue of the service that reads it: usage numbers go to the report
 * service, the rest to the notification service. Queues, not pub/sub: Redis keeps an event
 * until it has been handled, even if that service is down right now.
 */
export function eventPublisher(connection: ConnectionOptions, prefix?: string) {
  const options = { connection, ...(prefix ? { prefix } : {}) };
  const events = new Queue(EVENTS_QUEUE, options);
  const usage = new Queue(USAGE_QUEUE, options);
  const queues = [events, usage];
  const publish: Publish = async (event) => {
    const queue = usageEvent.safeParse(event).success ? usage : events;
    await queue.add(event.type, event, EVENT_OPTIONS);
  };
  return {
    queues,
    publish,
    ready: () => Promise.all(queues.map((q) => q.waitUntilReady())),
    close: () => Promise.all(queues.map((q) => q.close())),
  };
}

/**
 * When the queue is down, keeps the event in this service's own database instead of losing it.
 * sendPending sends it later.
 */
export function keepWhenQueueIsDown(db: SupabaseClient, publish: Publish): Publish {
  return async (event) => {
    try {
      await publish(event);
    } catch (error) {
      const saved = await db.from('pending_events').insert({ event });
      if (saved.error) throw new Error(`Event not queued and not saved: ${saved.error.message}`, { cause: error });
    }
  };
}

/** Sends the events that were saved while the queue was down. One is deleted only after it was queued, so none are lost. */
export async function sendPending(db: SupabaseClient, publish: Publish): Promise<void> {
  const rows = must(await db.from('pending_events').select('id, event').order('id').limit(100)) as {
    id: number;
    event: GalleryEvent | UsageEvent;
  }[];
  for (const { id, event } of rows) {
    await publish(event); // if the queue is still down, the rest waits for the next round
    const { error } = await db.from('pending_events').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }
}

/** Runs a task now and again after each pause, never twice at once. A failed round is logged and does not stop the next one. */
export function repeat(task: () => Promise<unknown>, pauseMs: number) {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const round = async () => {
    await task().catch((error) => console.error(error));
    if (!stopped) timer = setTimeout(() => (running = round()), pauseMs);
  };
  let running = round();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}

/** Finishes the running work before the process stops. Anything still queued stays in Redis. */
export function onShutdown(close: () => Promise<unknown>) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      // Closing can hang while Redis is down. Docker kills the container after 10 seconds anyway.
      setTimeout(() => process.exit(1), 8000).unref();
      close().then(
        () => process.exit(0),
        (error) => {
          console.error(error);
          process.exit(1);
        },
      );
    });
  }
}

export const port = (fallback: number) => ({ port: Number(process.env.PORT ?? fallback), host: '0.0.0.0' });
