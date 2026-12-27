import { createService, type Deps, type ServiceOptions } from '@gallery/server';
import { notificationRoutes } from './notifications';

export function buildNotifications(deps: Deps, options?: ServiceOptions) {
  const app = createService(options);
  notificationRoutes(app, deps);
  return app;
}
