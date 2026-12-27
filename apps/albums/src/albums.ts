import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import { albumInput, albumPatch, CATEGORIES, isLinkActive, shareInput, type Album, type ShareLink } from '@gallery/shared';
import {
  allRows,
  HttpError,
  internalRoutes,
  manageableAlbum,
  must,
  optionalUser,
  reportUsage,
  requireUser,
  viewableAlbum,
  type AccessDeps,
  type AlbumsApi,
  type Deps,
  type PhotosApi,
  type Publish,
  type ShareAccess,
} from '@gallery/server';

export interface AlbumDeps extends Deps {
  publish: Publish;
  photos: Pick<PhotosApi, 'covers' | 'deleteAlbum' | 'deleteFaces'>;
  serviceToken: string;
  webOrigin: string;
}

type IdParams = { Params: { id: string } };

/** Implements AlbumsApi on the service's own tables. Other services reach it under /internal. */
function ownAlbums(db: Deps['db']): AlbumsApi {
  return {
    async find(albumId, shareToken) {
      const [album, link] = await Promise.all([
        db.from('albums').select('*').eq('id', albumId).maybeSingle(),
        shareToken === undefined
          ? null
          : db.from('share_links').select('album_id, expires_at, revoked').eq('token', shareToken).maybeSingle(),
      ]);
      return album.data ? { album: album.data as Album, link: (link?.data as ShareAccess | null | undefined) ?? null } : null;
    },
    list: ({ owner, category }) =>
      allRows<Album>((from, to) => {
        let query = db.from('albums').select('*', { count: 'exact' });
        if (owner) query = query.eq('owner_id', owner);
        if (category) query = query.eq('category', category);
        return query.order('created_at', { ascending: false }).order('id').range(from, to);
      }),
  };
}

export function albumRoutes(app: FastifyInstance, albumDeps: AlbumDeps) {
  const albums = ownAlbums(albumDeps.db);
  const deps: AlbumDeps & AccessDeps = { ...albumDeps, albums };

  internalRoutes(app, deps.serviceToken, (internal) => {
    internal.get<IdParams>('/internal/albums/:id', async (req) => {
      const token = req.headers['x-share-token'];
      const found = await albums.find(req.params.id, typeof token === 'string' ? token : undefined);
      if (!found) throw new HttpError(404, 'Not found');
      return found;
    });
    internal.get('/internal/albums', async (req) =>
      albums.list(z.object({ owner: z.uuid().optional(), category: z.enum(CATEGORIES).optional() }).parse(req.query)),
    );
  });

  /** Adds the cover of each album. The list is still returned when the photo service is unavailable. */
  async function withCovers(list: Album[]): Promise<Album[]> {
    if (list.length === 0) return [];
    const covers = await deps.photos.covers(list.map((a) => a.id)).catch((error) => {
      app.log.error(error);
      return {} as Record<string, string | null>;
    });
    return list.map((album) => ({ ...album, coverUrl: covers[album.id] ?? null }));
  }

  /** Sends one event the first time someone other than the owner opens a share link. */
  async function reportFirstOpen(req: FastifyRequest, link: ShareLink) {
    const album = must(
      await deps.db.from('albums').select('owner_id, title').eq('id', link.album_id).single(),
    ) as { owner_id: string; title: string };
    const user = await optionalUser(deps, req);
    if (user?.id === album.owner_id) return;
    // The null condition lets only one request succeed, so each link sends one event.
    const claimed = must(
      await deps.db
        .from('share_links')
        .update({ first_opened_at: new Date().toISOString() })
        .eq('id', link.id)
        .is('first_opened_at', null)
        .select('id'),
    );
    if (claimed.length === 0) return;
    try {
      await deps.publish({
        type: 'share.opened',
        shareId: link.id,
        albumId: link.album_id,
        ownerId: album.owner_id,
        albumTitle: album.title,
      });
    } catch (error) {
      // Release the claim, so that the next visit sends the event.
      await deps.db.from('share_links').update({ first_opened_at: null }).eq('id', link.id);
      throw error;
    }
  }

  app.get('/albums', async (req) => {
    const user = await requireUser(deps, req);
    const albums = must(
      await deps.db.from('albums').select('*').eq('owner_id', user.id).order('created_at', { ascending: false }),
    );
    return withCovers(albums as Album[]);
  });

  app.get('/public/albums', async () => {
    const albums = must(
      await deps.db
        .from('albums')
        .select('*')
        .eq('visibility', 'public')
        .order('created_at', { ascending: false })
        .limit(60),
    );
    return withCovers(albums as Album[]);
  });

  app.post('/albums', async (req, reply) => {
    const user = await requireUser(deps, req);
    const input = albumInput.parse(req.body);
    const album = must(
      await deps.db.from('albums').insert({ ...input, owner_id: user.id }).select().single(),
    );
    return reply.code(201).send(album);
  });

  app.get<IdParams>('/albums/:id', async (req) => {
    const { album, user } = await viewableAlbum(deps, req, req.params.id);
    await reportUsage(deps.publish, album, user, 'album.viewed');
    return { ...album, canManage: user !== null && (user.id === album.owner_id || user.role === 'admin') };
  });

  app.patch<IdParams>('/albums/:id', async (req) => {
    const { album } = await manageableAlbum(deps, req, req.params.id);
    const patch = albumPatch.parse(req.body);
    // Turning face grouping off deletes the stored biometric data.
    // The setting is changed first, because the image worker checks it before storing a face.
    const saved = must(await deps.db.from('albums').update(patch).eq('id', album.id).select().single());
    if (album.face_grouping && patch.face_grouping === false) {
      await deps.photos.deleteFaces(album.id).catch(async (error) => {
        // Restore the setting, because the face data still exists.
        await deps.db.from('albums').update({ face_grouping: album.face_grouping }).eq('id', album.id);
        throw error;
      });
    }
    return saved;
  });

  app.delete<IdParams>('/albums/:id', async (req, reply) => {
    const { album } = await manageableAlbum(deps, req, req.params.id);
    // Photos first: if this fails, the album still exists and the request can be repeated.
    await deps.photos.deleteAlbum(album.id);
    const { error } = await deps.db.from('albums').delete().eq('id', album.id);
    if (error) throw new Error(error.message);
    // The album is already deleted, so a queue error must not fail the request.
    await deps.publish({ type: 'album.deleted', albumId: album.id, at: new Date().toISOString() }).catch((e) => req.log.error(e));
    return reply.code(204).send();
  });

  app.post<IdParams>('/albums/:id/shares', async (req, reply) => {
    const { album, user } = await manageableAlbum(deps, req, req.params.id);
    const { expiresInHours } = shareInput.parse(req.body);
    const link = must(
      await deps.db
        .from('share_links')
        .insert({
          album_id: album.id,
          token: randomBytes(24).toString('base64url'),
          expires_at:
            expiresInHours === null ? null : new Date(Date.now() + expiresInHours * 3_600_000).toISOString(),
        })
        .select()
        .single(),
    ) as ShareLink;
    const url = `${deps.webOrigin}/s/${link.token}`;
    // The link is saved, so a queue error must not fail the request.
    await deps
      .publish({
        type: 'share.created',
        shareId: link.id,
        albumId: album.id,
        ownerId: album.owner_id,
        actorId: user.id,
        albumTitle: album.title,
      })
      .catch((error) => req.log.error(error));
    return reply.code(201).send({ ...link, url, qr: await QRCode.toDataURL(url, { width: 320 }) });
  });

  app.get<IdParams>('/albums/:id/shares', async (req) => {
    const { album } = await manageableAlbum(deps, req, req.params.id);
    return must(await deps.db.from('share_links').select('*').eq('album_id', album.id).eq('revoked', false));
  });

  app.delete<{ Params: { id: string; shareId: string } }>('/albums/:id/shares/:shareId', async (req, reply) => {
    const { album } = await manageableAlbum(deps, req, req.params.id);
    await deps.db
      .from('share_links')
      .update({ revoked: true })
      .eq('id', req.params.shareId)
      .eq('album_id', album.id);
    return reply.code(204).send();
  });

  app.get<{ Params: { token: string } }>('/shared/:token', async (req) => {
    const { data } = await deps.db.from('share_links').select('*').eq('token', req.params.token).maybeSingle();
    if (!data || !isLinkActive(data)) throw new HttpError(404, 'This link is invalid or has expired');
    // The guest gets access even if the event cannot be sent.
    await reportFirstOpen(req, data as ShareLink).catch((error) => req.log.error(error));
    return { albumId: data.album_id as string };
  });
}
