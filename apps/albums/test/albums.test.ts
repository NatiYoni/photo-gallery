import { describe, expect, it, vi } from 'vitest';
import type { PhotosApi } from '@gallery/server';
import { ADMIN, ALBUM, GUEST, OWNER, PHOTO, SERVICE_TOKEN, album, as, asService, fakeDb, link, photosApi } from '@gallery/server/testing';
import { buildAlbums } from '../src/app';

function setup(answer?: Parameters<typeof fakeDb>[0], publish = vi.fn(async (_event: object) => {}), photos: Partial<PhotosApi> = {}) {
  const { db, made } = fakeDb(answer);
  return { deps: { db, publish, photos: photosApi(photos), serviceToken: SERVICE_TOKEN, webOrigin: 'http://localhost:5173' }, made, publish };
}

describe('views and downloads follow one rule', () => {
  it('counts guests who open an album, not the owner', async () => {
    const url = `/albums/${ALBUM}`;
    const { deps, publish } = setup();
    const app = buildAlbums(deps);
    expect((await app.inject({ url, headers: as(OWNER) })).statusCode).toBe(200);
    expect(publish).not.toHaveBeenCalled();
    expect((await app.inject({ url })).statusCode).toBe(200);
    expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'album.viewed', albumId: ALBUM }));
  });
});

describe('share events', () => {
  const create = { method: 'POST' as const, url: `/albums/${ALBUM}/shares`, payload: { expiresInHours: 1 } };
  const claimOnce = () => {
    let opened = false;
    return ({ path, method, body }: { path: string; method: string; body: string }) => {
      if (path !== '/share_links' || method !== 'PATCH') return undefined;
      if (body.includes('null')) {
        opened = false; // the claim was given back
        return { body: [] };
      }
      const claimed = opened ? [] : [link];
      opened = true;
      return { body: claimed };
    };
  };

  it('says who created a link, and leaves the decision to notify to the notification service', async () => {
    const { deps, publish } = setup();
    const res = await buildAlbums(deps).inject({ ...create, headers: as(ADMIN) });
    expect(res.statusCode).toBe(201);
    expect(publish).toHaveBeenCalledExactlyOnceWith({
      type: 'share.created', shareId: PHOTO, albumId: ALBUM, ownerId: OWNER, actorId: ADMIN, albumTitle: 'Trip',
    });
  });
  it('still returns the link when the queue is down', async () => {
    const { deps } = setup(undefined, vi.fn(() => Promise.reject(new Error('Redis is down'))));
    expect((await buildAlbums(deps).inject({ ...create, headers: as(OWNER) })).statusCode).toBe(201);
  });
  it('sends one event, when someone else first opens the link', async () => {
    const { deps, publish } = setup(claimOnce());
    const app = buildAlbums(deps);
    await app.inject({ url: '/shared/tok', headers: as(OWNER) });
    expect(publish).not.toHaveBeenCalled();
    await app.inject({ url: '/shared/tok' });
    await app.inject({ url: '/shared/tok' });
    expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'share.opened', ownerId: OWNER, visitorName: null }));
  });
  it('names a signed-in visitor, once per person', async () => {
    const known = new Set<string>();
    const { deps, publish } = setup(({ path, method, body }) => {
      if (path !== '/link_visitors' || method !== 'POST') return undefined;
      if (known.has(body)) return { status: 409, body: { code: '23505', message: 'duplicate key' } };
      known.add(body);
      return { status: 201 };
    });
    const app = buildAlbums(deps);
    for (const user of [GUEST, GUEST, ADMIN]) await app.inject({ url: '/shared/tok', headers: as(user) });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'share.opened', visitorName: 'Abebe' }));
  });
  it('limits links to a private album to one day, also when it was public before', async () => {
    const hidden = ({ path, method }: { path: string; method: string }) =>
      path === '/albums' && method === 'GET' ? { body: { ...album, visibility: 'private' } } : undefined;
    const app = buildAlbums(setup(hidden).deps);
    const status = async (expiresInHours: number | null) =>
      (await app.inject({ ...create, payload: { expiresInHours }, headers: as(OWNER) })).statusCode;
    expect([await status(24), await status(25), await status(null)]).toEqual([201, 400, 400]);

    const { deps, made } = setup();
    expect((await buildAlbums(deps).inject({ ...create, payload: { expiresInHours: null }, headers: as(OWNER) })).statusCode).toBe(201);
    await buildAlbums(deps).inject({ method: 'PATCH', url: `/albums/${ALBUM}`, headers: as(OWNER), payload: { visibility: 'private' } });
    expect(made('/share_links', 'PATCH').map((c) => c.query.get('expires_at')?.slice(0, 3))).toEqual(['is.', 'gt.']);
  });
  it('lets the guest in when the queue is down, and tries again for the next guest', async () => {
    const publish = vi.fn(async (_event: object) => {}).mockRejectedValueOnce(new Error('Redis is down'));
    const app = buildAlbums(setup(claimOnce(), publish).deps);
    expect((await app.inject({ url: '/shared/tok' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/shared/tok' })).statusCode).toBe(200);
    expect(publish).toHaveBeenCalledTimes(2);
  });
});

describe('editing an album', () => {
  it('saves the visibility, and never says face data is gone when deleting it failed', async () => {
    const ok = setup();
    const patch = { method: 'PATCH' as const, url: `/albums/${ALBUM}`, headers: as(OWNER) };
    await buildAlbums(ok.deps).inject({ ...patch, payload: { visibility: 'private' } });
    expect(JSON.parse(ok.made('/albums', 'PATCH')[0]!.body)).toEqual({ visibility: 'private' });

    const grouped = ({ path, method }: { path: string; method: string }) =>
      path === '/albums' && method === 'GET' ? { body: { ...album, face_grouping: true } } : undefined;
    const bad = setup(grouped, undefined, { deleteFaces: () => Promise.reject(new Error('down')) });
    const res = await buildAlbums(bad.deps).inject({ ...patch, payload: { face_grouping: false } });
    expect(res.statusCode).toBe(500);
    // Switched off and, because the data is still there, on again.
    expect(bad.made('/albums', 'PATCH').map((c) => c.body)).toEqual(['{"face_grouping":false}', '{"face_grouping":true}']);
  });
});

describe('album category', () => {
  it('can be changed to a known category only', async () => {
    const { deps, made } = setup();
    const patch = { method: 'PATCH' as const, url: `/albums/${ALBUM}`, headers: as(OWNER) };
    expect((await buildAlbums(deps).inject({ ...patch, payload: { category: 'wedding' } })).statusCode).toBe(200);
    expect(JSON.parse(made('/albums', 'PATCH')[0]!.body)).toEqual({ category: 'wedding' });
    expect((await buildAlbums(deps).inject({ ...patch, payload: { category: 'cars' } })).statusCode).toBe(400);
    expect(made('/albums', 'PATCH')).toHaveLength(1);
  });
});

describe('album covers', () => {
  it('come from the photo service, and the lists still work without it', async () => {
    for (const url of ['/albums', '/public/albums']) {
      const cover = async (photos: Partial<PhotosApi>) =>
        (await buildAlbums(setup(undefined, undefined, photos).deps).inject({ url, headers: as(OWNER) })).json<object[]>();
      expect(await cover({})).toMatchObject([{ coverUrl: '/signed' }]);
      expect(await cover({ covers: async () => ({ [ALBUM]: null }) })).toMatchObject([{ title: 'Trip', coverUrl: null }]);
      expect(await cover({ covers: () => Promise.reject(new Error('down')) })).toMatchObject([{ title: 'Trip', coverUrl: null }]);
    }
  });
});

describe('deleting an album', () => {
  const remove = { method: 'DELETE' as const, url: `/albums/${ALBUM}`, headers: as(OWNER) };
  it('deletes the photos first, and keeps the album when that fails', async () => {
    const bad = setup(undefined, undefined, { deleteAlbum: () => Promise.reject(new Error('down')) });
    expect((await buildAlbums(bad.deps).inject(remove)).statusCode).toBe(500);
    expect(bad.made('/albums', 'DELETE')).toHaveLength(0);

    const deleteAlbum = vi.fn(async () => {});
    const ok = setup(undefined, undefined, { deleteAlbum });
    expect((await buildAlbums(ok.deps).inject(remove)).statusCode).toBe(204);
    expect(deleteAlbum).toHaveBeenCalledExactlyOnceWith(ALBUM);
    expect(ok.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'album.deleted', albumId: ALBUM }));
  });
});

describe('answers for other services', () => {
  it('are refused without the service token, even for an admin', async () => {
    const app = buildAlbums(setup().deps);
    for (const url of [`/internal/albums/${ALBUM}`, '/internal/albums']) {
      expect((await app.inject({ url })).statusCode).toBe(401);
      expect((await app.inject({ url, headers: { ...as(ADMIN), 'x-service-token': 'wrong' } })).statusCode).toBe(401);
      expect((await app.inject({ url, headers: asService })).statusCode).toBe(200);
    }
  });
  it('contain the album and the link of the visitor', async () => {
    const app = buildAlbums(setup().deps);
    const get = async (headers = {}) => (await app.inject({ url: `/internal/albums/${ALBUM}`, headers: { ...asService, ...headers } })).json<object>();
    expect(await get()).toMatchObject({ album: { id: ALBUM, owner_id: OWNER }, link: null });
    expect(await get({ 'x-share-token': 'tok' })).toMatchObject({ link: { album_id: ALBUM, revoked: false } });
  });
});
