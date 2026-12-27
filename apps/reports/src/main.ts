import { albumsClient, connectDb, consumerRedis, env, onShutdown, photosClient, port, serviceToken } from '@gallery/server';
import { buildReports } from './app';
import { consumeUsage } from './usage';

const db = connectDb('reports');
const token = serviceToken();
const app = buildReports(
  {
    db,
    albums: albumsClient(process.env.ALBUMS_URL ?? 'http://localhost:3001', token),
    photos: photosClient(process.env.PHOTOS_URL ?? 'http://localhost:3002', token),
  },
  { logger: true },
);
const consumer = consumeUsage({ db }, consumerRedis(env('REDIS_URL')));

await app.listen(port(3004));
onShutdown(() => Promise.all([app.close(), consumer.close()]));
