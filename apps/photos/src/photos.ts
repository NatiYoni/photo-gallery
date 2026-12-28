import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Photo } from '@gallery/shared';
import {
  allRows,
  HttpError,
  manageableAlbum,
  must,
  reportUsage,
  viewableAlbum,
  type AccessDeps,
  type Deps,
  type Publish,
} from '@gallery/server';

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export interface PhotoRow {
  id: string;
  album_id: string;
  owner_id: string;
  original_path: string;
  thumb_path: string | null;
  preview_path: string | null;
  status: 'processing' | 'ready' | 'failed';
  bytes: number;
  created_at: string;
}

export interface PhotoDeps extends AccessDeps {
  serviceToken: string;
  enqueuePhoto: (photoId: string) => Promise<void>;
  publish: Publish;
}

export const findPhoto = async (deps: Deps, id: string) =>
  must(await deps.db.from('photos').select('*').eq('id', id).maybeSingle()) as PhotoRow;

/**
 * Queues photos again that are still "processing" after a minute. This recovers photos whose job
 * was never created because the service stopped between saving and queueing them. For all others
 * it has no effect, because their job already exists.
 */
export async function requeueStuck(deps: Pick<PhotoDeps, 'db' | 'enqueuePhoto'>) {
  const minuteAgo = new Date(Date.now() - 60_000).toISOString();
  const rows = must(
    await deps.db.from('photos').select('id').eq('status', 'processing').lt('created_at', minuteAgo).order('created_at').limit(100),
  ) as { id: string }[];
  for (const { id } of rows) await deps.enqueuePhoto(id);
}

export function photoRoutes(app: FastifyInstance, deps: PhotoDeps) {
  const sign = async (path: string | null) =>
    path ? ((await deps.db.storage.from('thumbnails').createSignedUrl(path, 3600)).data?.signedUrl ?? null) : null;
  const toPhoto = async (p: PhotoRow): Promise<Photo> => ({
    id: p.id,
    album_id: p.album_id,
    status: p.status,
    bytes: p.bytes,
    created_at: p.created_at,
    thumbUrl: await sign(p.thumb_path),
    previewUrl: await sign(p.preview_path),
  });

  app.get<{ Params: { id: string } }>('/albums/:id/photos', async (req) => {
    const { album } = await viewableAlbum(deps, req, req.params.id);
    const rows = await allRows<PhotoRow>((from, to) =>
      deps.db
        .from('photos')
        .select('*', { count: 'exact' })
        .eq('album_id', album.id)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
    );
    return Promise.all(rows.map(toPhoto));
  });

  app.get<{ Params: { id: string } }>('/photos/:id', async (req) => {
    const photo = await findPhoto(deps, req.params.id);
    await viewableAlbum(deps, req, photo.album_id, photo.id);
    return toPhoto(photo);
  });

  app.post<{ Params: { id: string } }>('/albums/:id/photos', async (req, reply) => {
    const { album } = await manageableAlbum(deps, req, req.params.id);
    const file = await req.file();
    if (!file) throw new HttpError(400, 'No file');
    const ext = TYPES[file.mimetype];
    if (!ext) throw new HttpError(415, 'Only JPEG, PNG and WebP are allowed');
    const buffer = await file.toBuffer();
    const path = `${album.id}/${randomUUID()}.${ext}`;
    const upload = await deps.db.storage.from('originals').upload(path, buffer, { contentType: file.mimetype });
    if (upload.error) throw new Error(upload.error.message);
    const photo = must(
      await deps.db
        .from('photos')
        .insert({ album_id: album.id, owner_id: album.owner_id, original_path: path, bytes: buffer.length })
        .select()
        .single(),
    ) as PhotoRow;
    try {
      await deps.enqueuePhoto(photo.id);
    } catch (error) {
      // Without a job the photo would never be processed, so undo the upload.
      req.log.error(error);
      const undo = await deps.db.from('photos').delete().eq('id', photo.id);
      if (undo.error) req.log.error(undo.error);
      else await deps.db.storage.from('originals').remove([path]);
      throw new HttpError(503, 'Photo processing is not available right now. Please upload the photo again later.');
    }
    return reply.code(202).send({ id: photo.id, status: photo.status });
  });

  app.post<{ Params: { id: string } }>('/photos/:id/retry', async (req, reply) => {
    const photo = await findPhoto(deps, req.params.id);
    await manageableAlbum(deps, req, photo.album_id);
    const setStatus = (from: PhotoRow['status'], to: PhotoRow['status']) =>
      deps.db.from('photos').update({ status: to }).eq('id', photo.id).eq('status', from).select('id');
    // The status condition makes sure that only one of two simultaneous requests succeeds.
    if (must(await setStatus('failed', 'processing')).length === 0) throw new HttpError(409, 'Only a failed photo can be tried again');
    try {
      await deps.enqueuePhoto(photo.id);
    } catch (error) {
      req.log.error(error);
      const undo = await setStatus('processing', 'failed');
      if (undo.error) req.log.error(undo.error);
      throw new HttpError(503, 'Photo processing is not available right now. Please try again later.');
    }
    return reply.code(202).send({ id: photo.id, status: 'processing' });
  });

  app.delete<{ Params: { id: string } }>('/photos/:id', async (req, reply) => {
    const photo = await findPhoto(deps, req.params.id);
    await manageableAlbum(deps, req, photo.album_id);
    await deps.db.storage.from('originals').remove([photo.original_path]);
    const derived = [photo.thumb_path, photo.preview_path].filter((p): p is string => !!p);
    if (derived.length > 0) await deps.db.storage.from('thumbnails').remove(derived);
    await deps.db.from('photos').delete().eq('id', photo.id);
    return reply.code(204).send();
  });

  // Owners get the original. Everyone else gets the preview, which has EXIF/GPS removed.
  app.get<{ Params: { id: string } }>('/photos/:id/download', async (req) => {
    const photo = await findPhoto(deps, req.params.id);
    const { album, user } = await viewableAlbum(deps, req, photo.album_id, photo.id);
    const isOwner = user?.id === album.owner_id;
    const bucket = isOwner ? 'originals' : 'thumbnails';
    const path = isOwner ? photo.original_path : photo.preview_path;
    if (!path) throw new HttpError(409, 'Photo is still processing');
    const signed = await deps.db.storage.from(bucket).createSignedUrl(path, 60, { download: true });
    if (signed.error) throw new Error(signed.error.message);
    await reportUsage(deps.publish, album, user, 'photo.downloaded');
    return { url: signed.data.signedUrl };
  });
}
