import {
  connectDb,
  env,
  eventPublisher,
  keepWhenQueueIsDown,
  onShutdown,
  photosClient,
  port,
  producerRedis,
  repeat,
  sendPending,
  serviceToken,
} from '@gallery/server';
import { buildAlbums } from './app';

const db = connectDb('albums');
const token = serviceToken();
const events = eventPublisher(producerRedis(env('REDIS_URL')));
await events.ready();
const app = buildAlbums(
  {
    db,
    publish: keepWhenQueueIsDown(db, events.publish),
    photos: photosClient(process.env.PHOTOS_URL ?? 'http://localhost:3002', token),
    serviceToken: token,
    webOrigin: env('WEB_ORIGIN'),
  },
  { logger: true },
);

await app.listen(port(3001));
const stopSending = repeat(() => sendPending(db, events.publish), 30_000);
onShutdown(async () => {
  await Promise.all([app.close(), stopSending()]);
  await events.close();
});
