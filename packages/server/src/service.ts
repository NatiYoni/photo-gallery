import Fastify, { type FastifyInstance, type RouteOptions } from 'fastify';
import { ZodError } from 'zod';
import { HttpError } from './context';

export interface ServiceOptions {
  logger?: boolean;
  /** Called for every route. The contract test uses it to compare the routes with docs/openapi.yaml. */
  onRoute?: (route: RouteOptions) => void;
}

/** The part that is the same in every service: error answers and a health check. */
export function createService({ logger = false, onRoute }: ServiceOptions = {}): FastifyInstance {
  const app = Fastify({ logger });
  if (onRoute) app.addHook('onRoute', onRoute);

  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ message: 'Invalid input', issues: error.issues });
    const status = error.statusCode ?? 500;
    if (status >= 500) req.log.error(error);
    return reply.code(status).send({ message: status >= 500 && !(error instanceof HttpError) ? 'Something went wrong' : error.message });
  });

  app.get('/health', async () => ({ ok: true }));
  return app;
}
