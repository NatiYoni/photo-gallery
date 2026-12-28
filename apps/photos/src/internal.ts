import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allRows, internalRoutes, must } from '@gallery/server';
import type { PhotoDeps, PhotoRow } from './photos';

const albumList = z.object({ albumIds: z.array(z.uuid()) });
type IdParams = { Params: { id: string } };

/** Implements PhotosApi for the album and report services. */
export function photoInternalRoutes(app: FastifyInstance, { db, serviceToken }: PhotoDeps) {
  const forEach = async <T>(albumIds: string[], answer: (albumId: string) => Promise<T>) =>
    Object.fromEntries(await Promise.all(albumIds.map(async (id) => [id, await answer(id)] as const)));

  internalRoutes(app, serviceToken, (internal) => {
    internal.post('/internal/covers', async (req) =>
      forEach(albumList.parse(req.body).albumIds, async (albumId) => {
        const { data } = await db
          .from('photos')
          .select('thumb_path')
          .eq('album_id', albumId)
          .eq('status', 'ready')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!data?.thumb_path) return null;
        return (await db.storage.from('thumbnails').createSignedUrl(data.thumb_path as string, 3600)).data?.signedUrl ?? null;
      }),
    );

    internal.post('/internal/totals', async (req) =>
      forEach(albumList.parse(req.body).albumIds, async (albumId) => {
        const photos = await allRows<{ bytes: number }>((from, to) =>
          db.from('photos').select('bytes', { count: 'exact' }).eq('album_id', albumId).order('id').range(from, to),
        );
        return { photos: photos.length, bytes: photos.reduce((sum, p) => sum + p.bytes, 0) };
      }),
    );

    internal.delete<IdParams>('/internal/albums/:id/photos', async (req, reply) => {
      const photos = await allRows<Pick<PhotoRow, 'original_path' | 'thumb_path' | 'preview_path'>>((from, to) =>
        db
          .from('photos')
          .select('original_path, thumb_path, preview_path', { count: 'exact' })
          .eq('album_id', req.params.id)
          .order('id')
          .range(from, to),
      );
      const remove = async (bucket: string, files: string[]) => {
        if (files.length === 0) return;
        const { error } = await db.storage.from(bucket).remove(files);
        if (error) throw new Error(error.message);
      };
      // Storage deletes at most 1000 files per request; 400 photos have up to 800 derived files.
      for (let i = 0; i < photos.length; i += 400) {
        const part = photos.slice(i, i + 400);
        await remove('originals', part.map((p) => p.original_path));
        await remove('thumbnails', part.flatMap((p) => [p.thumb_path, p.preview_path]).filter((p): p is string => !!p));
      }
      // Comments and faces are removed by their foreign keys.
      must(await db.from('photos').delete().eq('album_id', req.params.id).select('id'));
      return reply.code(204).send();
    });

    internal.delete<IdParams>('/internal/albums/:id/faces', async (req, reply) => {
      const { error } = await db.from('faces').delete().eq('album_id', req.params.id);
      if (error) throw new Error(error.message);
      return reply.code(204).send();
    });
  });
}
