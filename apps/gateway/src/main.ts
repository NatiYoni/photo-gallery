import { env, onShutdown, port } from '@gallery/server';
import { buildGateway } from './app';

// The defaults are for development without Docker.
const app = await buildGateway(
  {
    webOrigin: env('WEB_ORIGIN'),
    upstreams: {
      albums: process.env.ALBUMS_URL ?? 'http://localhost:3001',
      photos: process.env.PHOTOS_URL ?? 'http://localhost:3002',
      notifications: process.env.NOTIFICATIONS_URL ?? 'http://localhost:3003',
      reports: process.env.REPORTS_URL ?? 'http://localhost:3004',
    },
  },
  { logger: true },
);
await app.listen(port(3000));
onShutdown(() => app.close());
