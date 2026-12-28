// How the services ask each other for data. No service reads the tables of another one.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Album, Category, PhotoNumbers } from '@gallery/shared';
import { HttpError } from './context';
import { env } from './runtime';

export interface ShareAccess {
  album_id: string;
  photo_id: string | null;
  expires_at: string | null;
  revoked: boolean;
}

/** What the album service tells the other services. */
export interface AlbumsApi {
  /** The album and, if a share token is given, its link. Null when there is no such album. */
  find(albumId: string, shareToken?: string): Promise<{ album: Album; link: ShareAccess | null } | null>;
  list(filter: { owner?: string | undefined; category?: Category | undefined }): Promise<Album[]>;
}

export interface PhotoTotals {
  photos: number;
  bytes: number;
  likes: number;
  dislikes: number;
  comments: number;
}

/** What the photo service does for the other services. Results are listed by album id. */
export interface PhotosApi {
  covers(albumIds: string[]): Promise<Record<string, string | null>>;
  totals(albumIds: string[]): Promise<Record<string, PhotoTotals>>;
  numbers(albumId: string): Promise<PhotoNumbers[]>;
  deleteAlbum(albumId: string): Promise<void>;
  deleteFaces(albumId: string): Promise<void>;
}

/**
 * Proves that a request comes from one of our services. All of them already have the secret key,
 * so the token is made from it and there is no extra setting to manage.
 */
export const serviceToken = () => createHmac('sha256', env('SUPABASE_SECRET_KEY')).update('internal api').digest('hex');

/** Adds routes under /internal. The gateway does not know them, and without the token they refuse. */
export function internalRoutes(app: FastifyInstance, token: string, routes: (scope: FastifyInstance) => void) {
  void app.register(async (scope) => {
    scope.addHook('onRequest', async (req) => {
      const given = Buffer.from(String(req.headers['x-service-token'] ?? ''));
      const expected = Buffer.from(token);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, 'For services only');
    });
    routes(scope);
  });
}

function caller(baseUrl: string, token: string) {
  return async (method: string, path: string, options: { body?: object; headers?: Record<string, string>; timeoutMs?: number } = {}) => {
    const down = (cause: unknown) => {
      console.error(`${method} ${baseUrl}${path}`, cause);
      return new HttpError(503, 'This part of the gallery is not available right now. Please try again later.');
    };
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'x-service-token': token, ...(options.body ? { 'content-type': 'application/json' } : {}), ...options.headers },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    }).catch((error) => {
      throw down(error);
    });
    if (!res.ok && res.status !== 404) throw down(await res.text());
    return res;
  };
}

export function albumsClient(baseUrl: string, token: string): AlbumsApi {
  const call = caller(baseUrl, token);
  return {
    async find(albumId, shareToken) {
      const headers: Record<string, string> = shareToken === undefined ? {} : { 'x-share-token': shareToken };
      const res = await call('GET', `/internal/albums/${encodeURIComponent(albumId)}`, { headers });
      return res.status === 404 ? null : ((await res.json()) as { album: Album; link: ShareAccess | null });
    },
    async list({ owner, category }) {
      const query = new URLSearchParams({ ...(owner ? { owner } : {}), ...(category ? { category } : {}) });
      return (await (await call('GET', `/internal/albums?${query}`)).json()) as Album[];
    },
  };
}

export function photosClient(baseUrl: string, token: string): PhotosApi {
  const call = caller(baseUrl, token);
  return {
    covers: async (albumIds) =>
      (await (await call('POST', '/internal/covers', { body: { albumIds } })).json()) as Record<string, string | null>,
    totals: async (albumIds) =>
      (await (await call('POST', '/internal/totals', { body: { albumIds } })).json()) as Record<string, PhotoTotals>,
    numbers: async (albumId) =>
      (await (await call('GET', `/internal/albums/${encodeURIComponent(albumId)}/photo-numbers`)).json()) as PhotoNumbers[],
    // Removing the files of a large album takes a while.
    deleteAlbum: async (albumId) =>
      void (await call('DELETE', `/internal/albums/${encodeURIComponent(albumId)}/photos`, { timeoutMs: 120_000 })),
    deleteFaces: async (albumId) => void (await call('DELETE', `/internal/albums/${encodeURIComponent(albumId)}/faces`)),
  };
}
