import type { SupabaseClient, User as AuthUser } from '@supabase/supabase-js';
import type { FastifyRequest } from 'fastify';
import { canManageAlbum, canViewAlbum, type Album, type GalleryEvent, type Role, type UsageEvent } from '@gallery/shared';
import type { AlbumsApi } from './services';

/** What every service needs. A service adds its own needs with `extends Deps`. */
export interface Deps {
  /** Opens the tables of this service only, see connectDb. */
  db: SupabaseClient;
}

/** For services that check who may see an album. The album service answers from its own tables, the others ask it. */
export interface AccessDeps extends Deps {
  albums: Pick<AlbumsApi, 'find'>;
}

export type Publish = (event: GalleryEvent | UsageEvent) => Promise<void>;

export interface User {
  id: string;
  name: string;
  role: Role;
}

/** The name and role are stored in Supabase Auth. Users can edit their own user_metadata, so the role is never read from there. */
export function toUser({ id, app_metadata, user_metadata }: Pick<AuthUser, 'id' | 'app_metadata' | 'user_metadata'>): User {
  const name = user_metadata?.name as unknown;
  return {
    id,
    name: (typeof name === 'string' && name.trim().slice(0, 80)) || 'User',
    role: app_metadata?.role === 'admin' ? 'admin' : 'owner',
  };
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export async function userFromToken(db: SupabaseClient, token: string): Promise<User | null> {
  const { data, error } = await db.auth.getUser(token);
  return error || !data.user ? null : toUser(data.user);
}

export async function optionalUser(deps: Deps, req: FastifyRequest): Promise<User | null> {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? userFromToken(deps.db, header.slice(7)) : null;
}

export async function requireUser(deps: Deps, req: FastifyRequest): Promise<User> {
  const user = await optionalUser(deps, req);
  if (!user) throw new HttpError(401, 'Sign in required');
  return user;
}

export async function requireAdmin(deps: Deps, req: FastifyRequest): Promise<User> {
  const user = await requireUser(deps, req);
  if (user.role !== 'admin') throw new HttpError(403, 'Only an admin can do this');
  return user;
}

export function must<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data === null) throw new HttpError(404, 'Not found');
  return result.data;
}

/**
 * Reads every row of a query. Supabase returns at most 1000 rows per request,
 * so ask page by page until we hold as many rows as the database counted.
 * The query needs { count: 'exact' } and a unique order, or pages could overlap.
 */
export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; count: number | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, count, error } = await page(rows.length, rows.length + 999);
    if (error || count === null) throw new Error(error?.message ?? 'The database sent no row count');
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length === 0 || rows.length >= count) return rows;
  }
}

/**
 * 404 (not 403) so private album ids are not confirmed to strangers.
 * Pass the photo id when the request is about one photo, because a link can be for that photo only.
 */
export async function viewableAlbum(deps: AccessDeps, req: FastifyRequest, albumId: string, photoId?: string) {
  const token = req.headers['x-share-token'];
  const [found, user] = await Promise.all([
    deps.albums.find(albumId, typeof token === 'string' ? token : undefined),
    optionalUser(deps, req),
  ]);
  if (!found || !canViewAlbum({ album: found.album, userId: user?.id, role: user?.role, link: found.link ?? undefined, photoId })) {
    throw new HttpError(404, 'Not found');
  }
  return { album: found.album, user };
}

export async function manageableAlbum(deps: AccessDeps, req: FastifyRequest, albumId: string) {
  const user = await requireUser(deps, req);
  const found = await deps.albums.find(albumId);
  if (!found || !canManageAlbum(found.album, user.id, user.role)) throw new HttpError(404, 'Not found');
  return { album: found.album, user };
}

/** One rule for all usage numbers: what the owner does in their own album is not counted. */
export async function reportUsage(publish: Publish, album: Album, user: User | null, type: 'album.viewed' | 'photo.downloaded') {
  if (user?.id === album.owner_id) return;
  // A lost count must not stop the visitor.
  await publish({ type, albumId: album.id, at: new Date().toISOString() }).catch(console.error);
}
