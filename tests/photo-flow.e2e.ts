// The whole gallery without the browser: gateway, four services and the image worker talk to each
// other over HTTP and through a real Redis. Only Supabase and the face model are replaced.
import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { fastify } from 'fastify';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Album, Notification, Photo } from '@gallery/shared';
import { albumsClient, consumerRedis, eventPublisher, keepWhenQueueIsDown, photosClient, producerRedis, sendPending, type Publish } from '@gallery/server';
import { buildAlbums } from '../apps/albums/src/app';
import { buildGateway } from '../apps/gateway/src/app';
import { buildNotifications } from '../apps/notifications/src/app';
import { consumeEvents } from '../apps/notifications/src/events';
import { buildPhotos } from '../apps/photos/src/app';
import { photoJobs } from '../apps/photos/src/jobs';
import { requeueStuck } from '../apps/photos/src/photos';
import { buildReports } from '../apps/reports/src/app';
import { consumeUsage } from '../apps/reports/src/usage';
import { processPhotos } from '../apps/worker/src/processor';
import { fakeSupabase } from './fake-supabase';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
// Own queue names in Redis, so this test never touches the jobs of a running gallery.
const prefix = `test-${randomUUID()}`;
const [OWNER, FRIEND, ADMIN] = [randomUUID(), randomUUID(), randomUUID()];

const push = vi.fn();
const sendMail = vi.fn(async () => {});
let supabase: Awaited<ReturnType<typeof fakeSupabase>>;
let gateway: string;
let photosDb: SupabaseClient;
let enqueuePhoto: (photoId: string) => Promise<void>;
let queueIsUp = true;
let sendSaved: () => Promise<void>;
let closeAll: () => Promise<void> = async () => {};

/** The services need each other's address before they start. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

beforeAll(async () => {
  const check = new Redis(REDIS_URL, { lazyConnect: true, retryStrategy: () => null });
  check.on('error', () => {});
  await check.connect().catch(() => {
    throw new Error(`This test needs Redis at ${REDIS_URL}. Start one with: docker run -d -p 6379:6379 redis:7-alpine`);
  });

  supabase = await fakeSupabase();
  await supabase.db.query(
    `insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
      ($1, 'owner@example.com', '{}', '{"name":"Owner"}'), ($2, 'friend@example.com', '{}', '{"name":"Friend"}'),
      ($3, 'admin@example.com', '{"role":"admin"}', '{"name":"Admin"}')`,
    [OWNER, FRIEND, ADMIN],
  );
  const open = (schema: string) =>
    createClient('http://supabase.test', 'key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: supabase.fetch },
      db: { schema },
    }) as unknown as SupabaseClient;

  // One face in every photo.
  const face = fastify();
  face.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  face.post('/detect', async () => ({ faces: [{ embedding: Array(512).fill(0.5) }] }));
  process.env.FACE_URL = await face.listen({ port: 0, host: '127.0.0.1' });
  process.env.FACE_SERVICE_TOKEN = 'test';

  const producer = producerRedis(REDIS_URL);
  const consumer = consumerRedis(REDIS_URL);
  const jobs = photoJobs(producer, prefix);
  const events = eventPublisher(producer, prefix);
  await Promise.all([jobs.queue.waitUntilReady(), events.ready()]);
  enqueuePhoto = jobs.enqueuePhoto;
  photosDb = open('photos');
  const publish: Publish = (event) => (queueIsUp ? events.publish(event) : Promise.reject(new Error('Redis is down')));

  const [albumsPort, photosPort] = [await freePort(), await freePort()];
  const token = 'internal-token';
  const albums = albumsClient(`http://127.0.0.1:${albumsPort}`, token);
  const photos = photosClient(`http://127.0.0.1:${photosPort}`, token);
  const listen = { port: 0, host: '127.0.0.1' };

  const albumsDb = open('albums');
  const albumService = buildAlbums({ db: albumsDb, photos, publish: keepWhenQueueIsDown(albumsDb, publish), serviceToken: token, webOrigin: 'http://web.test' });
  const photoService = await buildPhotos({ db: photosDb, albums, enqueuePhoto, publish: keepWhenQueueIsDown(photosDb, publish), serviceToken: token });
  const notificationService = buildNotifications({ db: open('notifications') });
  const reportService = buildReports({ db: open('reports'), albums, photos });
  const door = await buildGateway({
    webOrigin: 'http://web.test',
    upstreams: {
      albums: await albumService.listen({ ...listen, port: albumsPort }),
      photos: await photoService.listen({ ...listen, port: photosPort }),
      notifications: await notificationService.listen(listen),
      reports: await reportService.listen(listen),
    },
  });
  gateway = await door.listen(listen);
  sendSaved = async () => {
    await sendPending(albumsDb, publish);
    await sendPending(photosDb, publish);
  };

  const worker = processPhotos({ db: photosDb, albums, publish: events.publish }, consumer, prefix);
  const notifications = consumeEvents({ db: open('notifications'), push, sendMail }, consumer, prefix);
  const usage = consumeUsage({ db: open('reports') }, consumer, prefix);

  closeAll = async () => {
    await Promise.all([door, albumService, photoService, notificationService, reportService, face].map((app) => app.close()));
    await Promise.all([worker.close(), notifications.close(), usage.close()]);
    for (const queue of [jobs.queue, ...events.queues]) await queue.obliterate({ force: true });
    await Promise.all([jobs.queue.close(), events.close()]);
    for (const redis of [check, producer, consumer]) redis.disconnect();
    await supabase.db.close();
  };
}, 60_000);
afterAll(() => closeAll());
beforeEach(() => void push.mockClear());

/** A request from the browser, through the gateway. */
async function call<T = unknown>(method: string, path: string, user?: string, body?: object, headers: Record<string, string> = {}) {
  const form = body instanceof FormData;
  const res = await fetch(gateway + path, {
    method,
    headers: { ...(user ? { authorization: `Bearer ${user}` } : {}), ...(body && !form ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: form ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, json: (res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as T };
}
const newAlbum = async (more = {}) =>
  (await call<Album>('POST', '/albums', OWNER, { title: 'Trip', category: 'friends', visibility: 'private', ...more })).json.id;
const upload = (albumId: string, image: Buffer) => {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'a.jpg');
  return call<{ id: string; status: string }>('POST', `/albums/${albumId}/photos`, OWNER, form);
};
const picture = (width = 90, height = 60) => sharp({ create: { width, height, channels: 3, background: '#4a7' } }).jpeg().toBuffer();
const told = (type: Notification['type'], times = 1) =>
  vi.waitFor(() => expect(push.mock.calls.filter(([user, n]) => user === OWNER && (n as Notification).type === type)).toHaveLength(times), { timeout: 15_000 });
const photosOf = async (albumId: string) => (await call<Photo[]>('GET', `/albums/${albumId}/photos`, OWNER)).json;
const count = async (table: string) => (await supabase.db.query<{ n: number }>(`select count(*)::int n from ${table}`)).rows[0]!.n;

it('an uploaded photo gets a thumbnail, and its owner gets one notification', async () => {
  const album = await newAlbum();
  const answer = await upload(album, await picture(1200, 800));
  expect(answer).toMatchObject({ status: 202, json: { status: 'processing' } }); // the user does not wait for the worker
  const { id } = answer.json;
  await vi.waitFor(() => expect(sendMail).toHaveBeenCalled(), { timeout: 15_000 });

  const [photo] = await photosOf(album);
  expect(photo).toMatchObject({ id, status: 'ready' });
  expect(photo?.thumbUrl).toContain(`${id}-thumb.webp`);
  expect((await sharp(supabase.files.get(`thumbnails/${album}/${id}-thumb.webp`)).metadata()).width).toBe(480);
  expect((await call<Album[]>('GET', '/albums', OWNER)).json[0]?.coverUrl).toContain(`${id}-thumb.webp`);

  const list = (await call('GET', '/notifications', OWNER)).json;
  expect(list).toMatchObject([{ type: 'photo.processed', message: 'Your photo is ready' }]);
  expect(push).toHaveBeenCalledExactlyOnceWith(OWNER, expect.objectContaining({ type: 'photo.processed' }));
  expect(sendMail).toHaveBeenCalledExactlyOnceWith('owner@example.com', 'Gallery update', 'Your photo is ready');
});

it('a broken file ends as "failed", its owner is told, and can try again', async () => {
  const album = await newAlbum();
  const { id } = (await upload(album, Buffer.from('not an image'))).json;
  await told('photo.failed'); // after two retries with growing pauses (2 and 4 seconds)
  expect(await photosOf(album)).toMatchObject([{ status: 'failed' }]);

  // The file is repaired and the owner clicks "Try again".
  for (const file of supabase.files.keys()) if (file.startsWith(`originals/${album}`)) supabase.files.set(file, await picture());
  expect((await call('POST', `/photos/${id}/retry`, FRIEND)).status).toBe(404);
  expect((await call('POST', `/photos/${id}/retry`, OWNER)).status).toBe(202);
  await told('photo.processed');
  expect(await photosOf(album)).toMatchObject([{ status: 'ready' }]);
});

it('a photo that was saved but never queued is found and processed', async () => {
  const album = await newAlbum();
  const path = `${album}/lost.jpg`;
  supabase.files.set(`originals/${path}`, await picture());
  await supabase.db.query(`insert into photos.photos (album_id, owner_id, original_path, bytes, created_at) values ($1, $2, $3, 1, now() - interval '2 minutes')`, [album, OWNER, path]);
  await Promise.all([requeueStuck({ db: photosDb, enqueuePhoto }), requeueStuck({ db: photosDb, enqueuePhoto })]);
  await told('photo.processed');
  expect(await photosOf(album)).toMatchObject([{ status: 'ready' }]);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await told('photo.processed'); // queued twice, processed once
});

it('comments and share links reach the owner later when Redis is down', async () => {
  const album = await newAlbum({ visibility: 'public' });
  const { id } = (await upload(album, await picture())).json;
  await told('photo.processed');
  queueIsUp = false;
  expect((await call('POST', `/photos/${id}/comments`, FRIEND, { body: 'Nice' })).status).toBe(201);
  expect((await call('POST', `/albums/${album}/shares`, ADMIN, { expiresInHours: 1 })).status).toBe(201);
  await expect(sendSaved()).rejects.toThrow('Redis is down');
  queueIsUp = true;
  await sendSaved();
  await Promise.all([told('comment.created'), told('share.created')]);
  expect(await count('albums.pending_events') + (await count('photos.pending_events'))).toBe(0);
});

it('a private album opens with its link only, and only the author changes a comment', async () => {
  const album = await newAlbum();
  const { id } = (await upload(album, await picture())).json;
  const { token } = (await call<{ token: string }>('POST', `/albums/${album}/shares`, OWNER, { expiresInHours: 1 })).json;
  const withLink = { 'x-share-token': token };
  expect((await call('GET', `/albums/${album}/photos`, FRIEND)).status).toBe(404);
  expect((await call('GET', `/albums/${album}/photos`, undefined, undefined, { 'x-share-token': 'wrong' })).status).toBe(404);
  expect((await call('GET', `/albums/${album}/photos`, undefined, undefined, withLink)).status).toBe(200);

  const comment = (await call<{ id: string }>('POST', `/photos/${id}/comments`, FRIEND, { body: 'Nice' }, withLink)).json;
  const url = `/photos/${id}/comments/${comment.id}`;
  expect((await call('PATCH', url, OWNER, { body: 'Bad' })).status).toBe(404);
  expect((await call('PATCH', url, FRIEND, { body: 'Great' }, withLink)).status).toBe(200);
  expect((await call('GET', `/photos/${id}/comments`, FRIEND, undefined, withLink)).json).toMatchObject([{ body: 'Great', author_name: 'Friend', mine: true }]);
  expect((await call('DELETE', url, FRIEND)).status).toBe(204);
  expect((await call('GET', `/photos/${id}/comments`, OWNER)).json).toEqual([]);
});

it('a link to one photo opens that photo and nothing else, and names the visitor', async () => {
  const album = await newAlbum();
  const [first, second] = [(await upload(album, await picture())).json.id, (await upload(album, await picture())).json.id];
  await told('photo.processed', 2);
  expect((await call('POST', `/albums/${album}/shares`, OWNER, { expiresInHours: 48 })).status).toBe(400);
  const { token } = (await call<{ token: string }>('POST', `/albums/${album}/shares`, OWNER, { expiresInHours: 24, photoId: first })).json;
  const withLink = { 'x-share-token': token };
  for (let visit = 0; visit < 2; visit++) {
    expect((await call('GET', `/shared/${token}`, FRIEND)).json).toEqual({ albumId: album, photoId: first });
  }
  const status = async (path: string) => (await call('GET', path, FRIEND, undefined, withLink)).status;
  for (const path of ['', '/comments', '/download']) {
    expect(await status(`/photos/${first}${path}`)).toBe(200);
    expect(await status(`/photos/${second}${path}`)).toBe(404);
  }
  expect([await status(`/albums/${album}`), await status(`/albums/${album}/photos`)]).toEqual([404, 404]);
  await told('share.opened');
  expect(push).toHaveBeenCalledWith(OWNER, expect.objectContaining({ message: 'Friend opened your share link for "Trip"' }));
});

it('people like public photos once, and the report counts them per photo', async () => {
  const album = await newAlbum({ category: 'exhibition', visibility: 'public' });
  const { id } = (await upload(album, await picture())).json;
  await told('photo.processed');
  const react = (user: string, value: string | null) => call('POST', `/photos/${id}/reactions`, user, { value });
  await react(OWNER, 'like');
  await react(FRIEND, 'like');
  expect((await react(FRIEND, 'dislike')).json).toEqual({ allowed: true, likes: 1, dislikes: 1, mine: 'dislike' });
  await call('POST', `/photos/${id}/comments`, FRIEND, { body: 'Nice 🎉' });
  const numbers = { likes: 1, dislikes: 1, comments: 1 };
  expect((await call('GET', '/reports?category=exhibition', OWNER)).json).toMatchObject([numbers]);
  expect((await call('GET', `/reports/albums/${album}/photos`, OWNER)).json).toMatchObject([{ photoId: id, ...numbers }]);
  expect((await call('GET', `/reports/albums/${album}/photos`, FRIEND)).status).toBe(404);
  expect((await react(FRIEND, null)).json).toEqual({ allowed: true, likes: 1, dislikes: 0, mine: null });
});

it('turning face grouping off deletes the face data', async () => {
  const album = await newAlbum({ face_grouping: true });
  const { id } = (await upload(album, await picture())).json;
  await told('photo.processed');
  expect((await call('GET', `/albums/${album}/face-groups`, OWNER)).json).toEqual([{ id: 1, photoIds: [id] }]);
  expect((await call('PATCH', `/albums/${album}`, OWNER, { face_grouping: false })).status).toBe(200);
  expect(await count('photos.faces')).toBe(0);
});

it('reports and admin pages combine the services, and deleting an album leaves nothing behind', async () => {
  const album = await newAlbum({ category: 'wedding', visibility: 'public' });
  const { id } = (await upload(album, await picture())).json;
  await told('photo.processed');
  for (const user of [OWNER, FRIEND, undefined]) {
    await call('GET', `/albums/${album}`, user);
    await call('GET', `/photos/${id}/download`, user);
  }
  const report = async () => (await call('GET', '/reports?category=wedding', OWNER)).json;
  await vi.waitFor(async () => expect(await report()).toMatchObject([{ title: 'Trip', photos: 1, views: 2, downloads: 2 }]), { timeout: 5000 });
  expect((await call('GET', '/reports', FRIEND)).json).toEqual([]);

  expect((await call('GET', '/admin/users', OWNER)).status).toBe(403);
  const users = (await call<{ id: string; albums: number }[]>('GET', '/admin/users', ADMIN)).json;
  expect(users.find((u) => u.id === OWNER)).toMatchObject({ name: 'Owner', email: 'owner@example.com', albums: await count('albums.albums') });
  expect((await call('PATCH', `/admin/users/${FRIEND}`, ADMIN, { role: 'admin' })).status).toBe(200);
  expect((await call('PATCH', `/admin/users/${randomUUID()}`, ADMIN, { role: 'admin' })).status).toBe(404);
  expect((await call('GET', '/me', FRIEND)).json).toMatchObject({ role: 'admin' });

  expect((await call('DELETE', `/albums/${album}`, OWNER)).status).toBe(204);
  expect([...supabase.files.keys()].filter((f) => f.includes(album))).toEqual([]);
  expect((await supabase.db.query('select 1 from photos.photos where album_id = $1', [album])).rows).toEqual([]);
  await vi.waitFor(async () => expect((await supabase.db.query('select 1 from reports.usage_events where album_id = $1', [album])).rows).toEqual([]), { timeout: 5000 });
});
