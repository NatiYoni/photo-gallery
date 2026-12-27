// The documents in docs/ and the running code must say the same.
import { readFileSync } from 'node:fs';
import type { RouteOptions } from 'fastify';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { EVENTS_QUEUE, galleryEvent, PHOTO_QUEUE, USAGE_QUEUE, usageEvent } from '@gallery/shared';
import type { ServiceOptions } from '@gallery/server';
import { ALBUM, albumsApi, fakeDb, photosApi, SERVICE_TOKEN } from '@gallery/server/testing';
import { buildAlbums } from '../apps/albums/src/app';
import { SERVICES, serviceFor, type ServiceName } from '../apps/gateway/src/routes';
import { buildNotifications } from '../apps/notifications/src/app';
import { buildPhotos } from '../apps/photos/src/app';
import { buildReports } from '../apps/reports/src/app';

const read = (file: string): unknown => parse(readFileSync(new URL(`../docs/${file}`, import.meta.url), 'utf8'));
const { db } = fakeDb();
const nothing = async () => {};
const [albums, photos, serviceToken] = [albumsApi(), photosApi(), SERVICE_TOKEN];
const build = {
  albums: (o: ServiceOptions) => buildAlbums({ db, photos, serviceToken, publish: nothing, webOrigin: 'http://localhost' }, o),
  photos: (o: ServiceOptions) => buildPhotos({ db, albums, serviceToken, publish: nothing, enqueuePhoto: nothing }, o),
  notifications: (o: ServiceOptions) => buildNotifications({ db }, o),
  reports: (o: ServiceOptions) => buildReports({ db, albums, photos }, o),
};

async function routesOf(service: ServiceName) {
  const found: string[] = [];
  const onRoute = (route: RouteOptions) => {
    for (const method of [route.method].flat()) {
      if (['HEAD', 'OPTIONS'].includes(method) || route.url === '/health') continue;
      found.push(`${method} ${route.url.replace(/:(\w+)/g, '{$1}')}`);
    }
  };
  await (await build[service]({ onRoute })).ready();
  return found.sort();
}

describe('OpenAPI contract', () => {
  const spec = read('openapi.yaml') as { paths: Record<string, Record<string, { tags?: string[] }>> };
  const documented = Object.entries(spec.paths).flatMap(([path, operations]) =>
    Object.entries(operations)
      .filter(([method]) => method !== 'parameters')
      .map(([method, operation]) => ({ route: `${method.toUpperCase()} ${path}`, path, service: operation.tags?.[0] })),
  );

  it.each(SERVICES)('%s has exactly the documented routes, and the gateway sends them there', async (service) => {
    const own = documented.filter((d) => d.service === service);
    expect(await routesOf(service)).toEqual(own.map((d) => d.route).sort());
    for (const { path } of own) {
      // What the services ask each other must not be reachable from outside.
      expect(serviceFor(path.replace(/\{\w+\}/g, ALBUM))).toBe(path.startsWith('/internal/') ? undefined : service);
    }
  });

  it('gives every route to one service', () => {
    const rest = documented.filter((d) => !SERVICES.includes(d.service as ServiceName));
    expect(rest).toEqual([{ route: 'GET /health', path: '/health', service: 'gateway' }]);
    expect(serviceFor('/socket.io/')).toBe('notifications');
    expect(serviceFor('/something-else')).toBeUndefined();
  });
});

describe('AsyncAPI contract', () => {
  interface Payload {
    required: string[];
    properties: { type: { const: string } };
  }
  const spec = read('asyncapi.yaml') as {
    channels: Record<string, { address: string; messages: Record<string, unknown> }>;
    components: { messages: Record<string, { payload: Payload }> };
  };

  it('has the same queues, event types and fields as the code', () => {
    expect(spec.channels.photoProcess?.address).toBe(PHOTO_QUEUE);
    expect(spec.channels.galleryEvents?.address).toBe(EVENTS_QUEUE);
    expect(spec.channels.galleryUsage?.address).toBe(USAGE_QUEUE);
    const inDocs = (channel: string) =>
      Object.keys(spec.channels[channel]!.messages)
        .map((name) => spec.components.messages[name]!.payload)
        .map((payload) => [payload.properties.type.const, [...payload.required].sort()])
        .sort();
    const inCode = (options: readonly { shape: { type: { value: string } } }[]) =>
      options.map((o) => [o.shape.type.value, Object.keys(o.shape).sort()]).sort();
    expect(inDocs('galleryEvents')).toEqual(inCode(galleryEvent.options));
    expect(inDocs('galleryUsage')).toEqual(inCode(usageEvent.options));
  });
});
