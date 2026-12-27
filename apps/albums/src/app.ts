import { createService, type ServiceOptions } from '@gallery/server';
import { albumRoutes, type AlbumDeps } from './albums';

export function buildAlbums(deps: AlbumDeps, options?: ServiceOptions) {
  const app = createService(options);
  albumRoutes(app, deps);
  return app;
}
