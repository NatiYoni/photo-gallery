import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import proxy from '@fastify/http-proxy';
import rateLimit from '@fastify/rate-limit';
import type { FastifyRequest } from 'fastify';
import { createService, HttpError, type ServiceOptions } from '@gallery/server';
import { serviceFor, type ServiceName } from './routes';

export interface GatewayConfig {
  webOrigin: string;
  upstreams: Record<ServiceName, string>;
}

const pathOf = (req: FastifyRequest) => req.url.split('?')[0] ?? '/';

/**
 * The one public door. It knows where each address lives and applies the rules that must count
 * for all services together (CORS, rate limit, security headers). It does not decide who may see
 * what: every service checks the access token itself.
 */
export async function buildGateway({ webOrigin, upstreams }: GatewayConfig, options?: ServiceOptions) {
  const app = createService(options);
  await app.register(helmet);
  await app.register(cors, { origin: webOrigin, methods: ['GET', 'POST', 'PATCH', 'DELETE'] });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  const onError = (reply: { code: (status: number) => { send: (body: object) => unknown } }, { error }: { error: Error }) => {
    app.log.error(error);
    reply.code(503).send({ message: 'This part of the gallery is not available right now. Please try again later.' });
  };

  // Live notifications use a WebSocket, which has to be passed on differently from a normal request.
  await app.register(proxy, {
    prefix: '/socket.io',
    rewritePrefix: '/socket.io',
    upstream: upstreams.notifications,
    websocket: true,
    httpMethods: ['GET', 'POST'],
    replyOptions: { onError },
  });
  await app.register(proxy, {
    upstream: '',
    httpMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
    preHandler: async (req) => {
      if (!serviceFor(pathOf(req))) throw new HttpError(404, 'Not found');
    },
    replyOptions: {
      getUpstream: (req) => upstreams[serviceFor(pathOf(req as FastifyRequest))!],
      onError,
    },
  });
  return app;
}
