import { Queue, type ConnectionOptions } from 'bullmq';
import { PHOTO_QUEUE } from '@gallery/shared';

export function photoJobs(connection: ConnectionOptions, prefix?: string) {
  const queue = new Queue(PHOTO_QUEUE, { connection, ...(prefix ? { prefix } : {}) });
  return {
    queue,
    enqueuePhoto: async (photoId: string) => {
      // BullMQ ignores a job whose id already exists, so a photo is queued at most once at a time.
      // Finished jobs must be removed, otherwise their id would block later attempts.
      await queue.add(
        'process',
        { photoId },
        { jobId: photoId, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: true, removeOnFail: true },
      );
    },
  };
}
