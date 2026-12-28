import {
  albumsClient,
  connectDb,
  env,
  eventPublisher,
  keepWhenQueueIsDown,
  onShutdown,
  port,
  producerRedis,
  repeat,
  sendPending,
  serviceToken,
} from '@gallery/server';
import { buildPhotos } from './app';
import { photoJobs } from './jobs';
import { requeueStuck } from './photos';

const db = connectDb('photos');
const token = serviceToken();
const redis = producerRedis(env('REDIS_URL'));
const jobs = photoJobs(redis);
const events = eventPublisher(redis);
await Promise.all([jobs.queue.waitUntilReady(), events.ready()]);
const { enqueuePhoto } = jobs;
const app = await buildPhotos(
  {
    db,
    enqueuePhoto,
    publish: keepWhenQueueIsDown(db, events.publish),
    albums: albumsClient(process.env.ALBUMS_URL ?? 'http://localhost:3001', token),
    serviceToken: token,
  },
  { logger: true },
);

await app.listen(port(3002));
const stopChecking = repeat(() => requeueStuck({ db, enqueuePhoto }), 60_000);
const stopSending = repeat(() => sendPending(db, events.publish), 30_000);
onShutdown(async () => {
  await Promise.all([app.close(), stopChecking(), stopSending()]);
  await Promise.all([jobs.queue.close(), events.close()]);
});
