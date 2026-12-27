import { createService, type ServiceOptions } from '@gallery/server';
import { adminRoutes } from './admin';
import { reportRoutes, type ReportDeps } from './reports';

export function buildReports(deps: ReportDeps, options?: ServiceOptions) {
  const app = createService(options);
  reportRoutes(app, deps);
  adminRoutes(app, deps);
  return app;
}
