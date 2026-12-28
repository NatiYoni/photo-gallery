import multipart from '@fastify/multipart';
import { createService, type ServiceOptions } from '@gallery/server';
import { commentRoutes } from './comments';
import { faceRoutes } from './faces';
import { photoInternalRoutes } from './internal';
import { photoRoutes, type PhotoDeps } from './photos';
import { reactionRoutes } from './reactions';

export async function buildPhotos(deps: PhotoDeps, options?: ServiceOptions) {
  const app = createService(options);
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
  photoRoutes(app, deps);
  commentRoutes(app, deps);
  reactionRoutes(app, deps);
  faceRoutes(app, deps);
  photoInternalRoutes(app, deps);
  return app;
}
