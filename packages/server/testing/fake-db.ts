// For tests only. The Supabase client is real; only the network behind it is faked.
import { createClient } from '@supabase/supabase-js';
import type { Album } from '@gallery/shared';
import type { AlbumsApi, PhotosApi } from '../src';

export const OWNER = '11111111-1111-4111-8111-111111111111';
export const ADMIN = '22222222-2222-4222-8222-222222222222';
export const GUEST = '33333333-3333-4333-8333-333333333333';
export const ALBUM = '44444444-4444-4444-8444-444444444444';
export const PHOTO = '55555555-5555-4555-8555-555555555555';
export const album = { id: ALBUM, owner_id: OWNER, title: 'Trip', category: 'friends', visibility: 'public', face_grouping: false, created_at: '2026-01-01' } satisfies Album;
export const photo = { id: PHOTO, album_id: ALBUM, owner_id: OWNER, original_path: 'o.jpg', thumb_path: 't.webp', preview_path: 'p.webp', status: 'ready', bytes: 5 };
export const link = { id: PHOTO, album_id: ALBUM, photo_id: null, token: 'tok', expires_at: null, revoked: false };

type Reply = { body?: unknown; status?: number; total?: number };
export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
}

/** The access token is the user id. `answer` may override any request. */
export function fakeDb(answer: (call: Call) => Reply | undefined = () => undefined) {
  const calls: Call[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/(rest|storage|auth)\/v1/, ''),
      query: url.searchParams,
      body: typeof init?.body === 'string' ? init.body : '',
    };
    calls.push(call);
    const one = headers.get('accept')?.includes('pgrst.object') ?? false;
    const defaults = (): Reply => {
      const { method, path } = call;
      if (path === '/user') {
        const id = headers.get('authorization')?.slice(7);
        // user_metadata can be changed by the user, so a role in there must not count.
        return { body: { id, app_metadata: { role: id === ADMIN ? 'admin' : 'owner' }, user_metadata: { name: 'Abebe', role: 'admin' } } };
      }
      if (path === '/albums') return { body: one ? album : [album], total: 1 };
      if (path === '/photos') return { body: one ? photo : [photo], total: 1 };
      if (path === '/share_links') return { body: one || method === 'POST' ? link : [link] };
      if (path === '/notifications') return { body: { id: PHOTO, ...(JSON.parse(call.body || '{}') as object) } };
      if (path.startsWith('/object/sign')) return { body: { signedURL: '/signed' } };
      return { body: one ? {} : [], total: 0 };
    };
    const { body, status = 200, total } = answer(call) ?? defaults();
    return new Response(status === 204 || call.method === 'HEAD' ? null : JSON.stringify(body ?? null), {
      status,
      headers: { 'content-type': 'application/json', ...(total === undefined ? {} : { 'content-range': `*/${total}` }) },
    });
  };
  const db = createClient('http://db.test', 'key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fakeFetch },
  });
  const made = (path: string, method = 'POST') => calls.filter((c) => c.path === path && c.method === method);
  return { db, made };
}

/** Stand-ins for the other services. */
export const albumsApi = (found: Partial<Album> = {}): AlbumsApi => ({
  find: async (id) => (id === ALBUM ? { album: { ...album, ...found }, link: null } : null),
  list: async () => [{ ...album, ...found }],
});
export const photosApi = (own: Partial<PhotosApi> = {}): PhotosApi => ({
  covers: async (ids) => Object.fromEntries(ids.map((id) => [id, '/signed'])),
  totals: async (ids) => Object.fromEntries(ids.map((id) => [id, { photos: 1, bytes: 5, likes: 4, dislikes: 1, comments: 2 }])),
  numbers: async () => [{ photoId: PHOTO, thumbUrl: '/signed', created_at: '2026-01-01', likes: 4, dislikes: 1, comments: 2 }],
  deleteAlbum: async () => {},
  deleteFaces: async () => {},
  ...own,
});
export const SERVICE_TOKEN = 'service-token';
export const asService = { 'x-service-token': SERVICE_TOKEN };
export const as = (userId: string) => ({ authorization: `Bearer ${userId}` });
