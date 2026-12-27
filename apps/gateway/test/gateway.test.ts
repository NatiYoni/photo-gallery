import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildGateway } from '../src/app';

let gateway: FastifyInstance;
const services: FastifyInstance[] = [];

/** A stand-in service that answers with its own name and what it received. */
async function standIn(name: string) {
  const app = Fastify();
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.all('/*', async (req) => ({
    name,
    url: req.url,
    token: req.headers.authorization,
    size: Buffer.isBuffer(req.body) ? req.body.length : undefined,
    body: Buffer.isBuffer(req.body) ? undefined : req.body,
  }));
  services.push(app);
  return app.listen({ port: 0, host: '127.0.0.1' });
}

beforeAll(async () => {
  gateway = await buildGateway({
    webOrigin: 'http://web.test',
    upstreams: {
      albums: await standIn('albums'),
      photos: await standIn('photos'),
      notifications: await standIn('notifications'),
      reports: 'http://127.0.0.1:1', // this one is down
    },
  });
});
afterAll(() => Promise.all([gateway.close(), ...services.map((s) => s.close())]));

describe('gateway', () => {
  it('passes the whole request to the right service', async () => {
    const headers = { authorization: 'Bearer t' };
    const read = await gateway.inject({ url: '/albums/1/photos?x=1', headers });
    expect(read.json()).toMatchObject({ name: 'photos', url: '/albums/1/photos?x=1', token: 'Bearer t' });
    const write = await gateway.inject({ method: 'POST', url: '/albums', headers, payload: { title: 'Trip' } });
    expect(write.json()).toMatchObject({ name: 'albums', body: { title: 'Trip' } });
  });
  it('passes a large upload through unchanged', async () => {
    const payload = Buffer.alloc(900_000, 'a');
    const headers = { 'content-type': 'multipart/form-data; boundary=x' };
    const res = await gateway.inject({ method: 'POST', url: '/albums/1/photos', headers, payload });
    expect(res.json()).toMatchObject({ name: 'photos', size: payload.length });
  });
  it('keeps the other services working when one is down', async () => {
    const down = await gateway.inject({ url: '/reports' });
    expect(down.statusCode).toBe(503);
    expect(down.json<{ message: string }>().message).toMatch(/not available right now/);
    expect((await gateway.inject({ url: '/albums' })).statusCode).toBe(200);
  });
  it('answers CORS itself and refuses unknown addresses', async () => {
    const preflight = await gateway.inject({
      method: 'OPTIONS',
      url: '/albums/1',
      headers: { origin: 'http://web.test', 'access-control-request-method': 'PATCH' },
    });
    expect(preflight.headers['access-control-allow-origin']).toBe('http://web.test');
    expect(preflight.headers['access-control-allow-methods']).toContain('PATCH');
    for (const url of ['/something', '/internal/albums', '/internal/albums/1/photos', '/albums/../internal/albums', '/albums/%2e%2e/internal/albums', '//internal/albums']) {
      expect((await gateway.inject({ url })).statusCode, url).toBe(404);
    }
  });
});
