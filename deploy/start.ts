// Runs the gateway, the four services and the image worker in one Node process, for a small
// free host that offers a single container. docker-compose.yml still runs each in its own.
// The services keep talking to each other over HTTP and Redis, exactly as they do there.
const publicPort = process.env.PORT ?? '3000';

const start = async (port: string, load: () => Promise<unknown>) => {
  process.env.PORT = port;
  await load();
};
// The ports are the defaults that the services expect from each other without Docker.
await start('3001', () => import('../apps/albums/src/main'));
await start('3002', () => import('../apps/photos/src/main'));
await start('3003', () => import('../apps/notifications/src/main'));
await start('3004', () => import('../apps/reports/src/main'));
await import('../apps/worker/src/main');
// Last, so that the public address only answers when everything behind it is ready.
await start(publicPort, () => import('../apps/gateway/src/main'));
