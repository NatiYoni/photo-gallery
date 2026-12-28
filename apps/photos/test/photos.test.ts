import { describe, expect, it, vi } from 'vitest';
import { ALBUM, GUEST, OWNER, PHOTO, SERVICE_TOKEN, albumsApi, as, asService, fakeDb } from '@gallery/server/testing';
import { buildPhotos } from '../src/app';
import { requeueStuck, type PhotoDeps } from '../src/photos';

function setup(answer?: Parameters<typeof fakeDb>[0], extra: Partial<PhotoDeps> = {}) {
  const { db, made } = fakeDb(answer);
  const deps: PhotoDeps = { db, enqueuePhoto: async () => {}, publish: async () => {}, albums: albumsApi(), serviceToken: SERVICE_TOKEN, ...extra };
  return { deps, made };
}

describe('views and downloads follow one rule', () => {
  it('counts downloads by guests, not by the owner', async () => {
    const url = `/photos/${PHOTO}/download`;
    const publish = vi.fn(async () => {});
    const app = await buildPhotos(setup(undefined, { publish }).deps);
    expect((await app.inject({ url, headers: as(OWNER) })).statusCode).toBe(200);
    expect(publish).not.toHaveBeenCalled();
    expect((await app.inject({ url })).statusCode).toBe(200);
    expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'photo.downloaded', albumId: ALBUM }));
  });
});

describe('photo saved but not queued', () => {
  it('undoes the upload and tells the user', async () => {
    const { deps, made } = setup(undefined, { enqueuePhoto: () => Promise.reject(new Error('Redis is down')) });
    const res = await (await buildPhotos(deps)).inject({
      method: 'POST',
      url: `/albums/${ALBUM}/photos`,
      headers: { ...as(OWNER), 'content-type': 'multipart/form-data; boundary=x' },
      payload: '--x\r\ncontent-disposition: form-data; name="file"; filename="a.jpg"\r\ncontent-type: image/jpeg\r\n\r\nabc\r\n--x--\r\n',
    });
    expect(res.statusCode).toBe(503);
    expect(res.json<{ message: string }>().message).toMatch(/upload the photo again/);
    expect(made('/photos', 'DELETE')[0]?.query.get('id')).toBe(`eq.${PHOTO}`);
    expect(made('/object/originals', 'DELETE')).toHaveLength(1);
  });
});

describe('comment events', () => {
  const comment = { method: 'POST' as const, url: `/photos/${PHOTO}/comments`, headers: as(GUEST), payload: { body: 'Nice' } };
  const saved = ({ path }: { path: string }) => (path === '/comments' ? { body: { id: PHOTO, body: 'Nice' } } : undefined);

  it('sends an event with the author and the album owner', async () => {
    const publish = vi.fn(async () => {});
    const { deps } = setup(saved, { publish });
    expect((await (await buildPhotos(deps)).inject(comment)).statusCode).toBe(201);
    expect(publish).toHaveBeenCalledExactlyOnceWith({
      type: 'comment.created', commentId: PHOTO, photoId: PHOTO, albumId: ALBUM, ownerId: OWNER, actorId: GUEST, albumTitle: 'Trip',
    });
  });
  it('keeps the comment when the queue is down', async () => {
    const { deps } = setup(saved, { publish: () => Promise.reject(new Error('Redis is down')) });
    expect((await (await buildPhotos(deps)).inject(comment)).statusCode).toBe(201);
  });
});

describe('likes and dislikes', () => {
  const react = (value: unknown, headers = {}) => ({ method: 'POST' as const, url: `/photos/${PHOTO}/reactions`, headers, payload: { value } });

  it('need an account, a public album and a known value', async () => {
    const { deps, made } = setup();
    const app = await buildPhotos(deps);
    expect((await app.inject(react('like'))).statusCode).toBe(401);
    expect((await app.inject(react('love', as(GUEST)))).statusCode).toBe(400);
    const hidden = await buildPhotos({ ...deps, albums: albumsApi({ visibility: 'private' }) });
    expect((await hidden.inject(react('like', as(GUEST)))).statusCode).toBe(404);
    expect((await hidden.inject(react('like', as(OWNER)))).statusCode).toBe(403);
    expect(made('/reactions')).toHaveLength(0);
    expect((await app.inject(react('like', as(GUEST)))).statusCode).toBe(200);
    expect(JSON.parse(made('/reactions')[0]!.body)).toEqual({ photo_id: PHOTO, user_id: GUEST, value: 'like' });
  });
});

describe('own comments', () => {
  const COMMENT = '66666666-6666-4666-8666-666666666666';
  const url = `/photos/${PHOTO}/comments/${COMMENT}`;
  /** One comment, written by the guest. Like the real database, it only answers when every filter matches. */
  const oneComment = ({ path, method, query, body }: { path: string; method: string; query: URLSearchParams; body: string }) => {
    if (path !== '/comments') return undefined;
    const row = { id: COMMENT, photo_id: PHOTO, author_id: GUEST, author_name: 'Guest', body: 'Nice', created_at: '2026-01-01' };
    const found = ['id', 'photo_id', 'author_id'].every((k) => [null, `eq.${row[k as 'id']}`].includes(query.get(k)));
    if (method === 'GET') return { body: [row] };
    if (method === 'PATCH') return { body: found ? { ...row, ...(JSON.parse(body) as object) } : null };
    return { body: found ? [row] : [] };
  };

  it('tells each visitor which comments are theirs', async () => {
    const app = await buildPhotos(setup(oneComment).deps);
    const list = async (headers = {}) => (await app.inject({ url: `/photos/${PHOTO}/comments`, headers })).json<object[]>();
    expect(await list(as(GUEST))).toMatchObject([{ author_name: 'Guest', mine: true }]);
    expect(await list(as(OWNER))).toMatchObject([{ mine: false }]);
    expect(await list()).toMatchObject([{ mine: false }]);
  });
  it('lets the author edit and delete, and nobody else', async () => {
    const app = await buildPhotos(setup(oneComment).deps);
    const edit = { method: 'PATCH' as const, url, payload: { body: 'Very nice' } };
    expect((await app.inject({ ...edit, headers: as(GUEST) })).json()).toMatchObject({ body: 'Very nice' });
    expect((await app.inject({ ...edit, headers: as(OWNER) })).statusCode).toBe(404);
    expect((await app.inject({ ...edit })).statusCode).toBe(401);
    expect((await app.inject({ ...edit, headers: as(GUEST), payload: { body: '  ' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url, headers: as(OWNER) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url, headers: as(GUEST) })).statusCode).toBe(204);
  });
});

describe('photos that did not get processed', () => {
  const failedOnce = () => {
    let status = 'failed';
    return ({ path, method, query, body }: { path: string; method: string; query: URLSearchParams; body: string }) => {
      if (path !== '/photos' || method !== 'PATCH') return undefined;
      if (query.get('status') !== `eq.${status}`) return { body: [] };
      status = (JSON.parse(body) as { status: string }).status;
      return { body: [{ id: PHOTO }] };
    };
  };
  const retry = { method: 'POST' as const, url: `/photos/${PHOTO}/retry` };

  it('tries a failed photo again, once per click, for people who manage the album', async () => {
    const enqueuePhoto = vi.fn(async () => {});
    const app = await buildPhotos(setup(failedOnce(), { enqueuePhoto }).deps);
    expect((await app.inject({ ...retry, headers: as(GUEST) })).statusCode).toBe(404);
    expect((await app.inject({ ...retry, headers: as(OWNER) })).statusCode).toBe(202);
    expect((await app.inject({ ...retry, headers: as(OWNER) })).statusCode).toBe(409);
    expect(enqueuePhoto).toHaveBeenCalledExactlyOnceWith(PHOTO);
  });
  it('leaves the photo on "failed" when the queue is down, so it can be tried later', async () => {
    let up = false;
    const enqueuePhoto = () => (up ? Promise.resolve() : Promise.reject(new Error('Redis is down')));
    const app = await buildPhotos(setup(failedOnce(), { enqueuePhoto }).deps);
    expect((await app.inject({ ...retry, headers: as(OWNER) })).statusCode).toBe(503);
    up = true;
    expect((await app.inject({ ...retry, headers: as(OWNER) })).statusCode).toBe(202);
  });
  it('queues photos again that have been "processing" for more than a minute', async () => {
    const enqueuePhoto = vi.fn(async () => {});
    let query = new URLSearchParams();
    const { deps } = setup((call) => (call.path === '/photos' ? ((query = call.query), { body: [{ id: PHOTO }] }) : undefined), { enqueuePhoto });
    await requeueStuck(deps);
    expect(enqueuePhoto).toHaveBeenCalledExactlyOnceWith(PHOTO);
    expect(query.get('status')).toBe('eq.processing');
    expect(Date.parse(query.get('created_at')!.slice(3))).toBeLessThanOrEqual(Date.now() - 60_000);
  });
});

describe('answers for other services', () => {
  const totals = { method: 'POST' as const, url: '/internal/totals', payload: { albumIds: [ALBUM] } };

  it('are refused without the service token', async () => {
    const app = await buildPhotos(setup().deps);
    expect((await app.inject(totals)).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url: `/internal/albums/${ALBUM}/photos`, headers: as(OWNER) })).statusCode).toBe(401);
  });
  it('count every photo when the database returns 1000 rows at most', async () => {
    const { deps } = setup(({ path, query }) => {
      if (path !== '/photo_numbers') return undefined;
      const rest = 2500 - Number(query.get('offset') ?? 0);
      return { body: Array.from({ length: Math.min(rest, 1000) }, () => ({ bytes: 10, likes: 1, dislikes: 0, comments: 2 })), total: 2500 };
    });
    const res = await (await buildPhotos(deps)).inject({ ...totals, headers: asService });
    expect(res.json()).toEqual({ [ALBUM]: { photos: 2500, bytes: 25_000, likes: 2500, dislikes: 0, comments: 5000 } });
  });
  it('keep the rows when the files of an album cannot be deleted', async () => {
    const { deps, made } = setup(({ path, method }) =>
      path === '/object/originals' && method === 'DELETE' ? { status: 500, body: { message: 'down' } } : undefined,
    );
    const res = await (await buildPhotos(deps)).inject({ method: 'DELETE', url: `/internal/albums/${ALBUM}/photos`, headers: asService });
    expect(res.statusCode).toBe(500);
    expect(made('/photos', 'DELETE')).toHaveLength(0);
  });
});
