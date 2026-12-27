import { albumsClient, connectDb, consumerRedis, env, eventPublisher, onShutdown, serviceToken } from '@gallery/server';
import { processPhotos } from './processor';

const redis = consumerRedis(env('REDIS_URL'));
const events = eventPublisher(redis);
const albums = albumsClient(process.env.ALBUMS_URL ?? 'http://localhost:3001', serviceToken());
const worker = processPhotos({ db: connectDb('photos'), albums, publish: events.publish }, redis);
console.log('Image worker is waiting for photos');

onShutdown(async () => {
  await worker.close();
  await events.close();
});
