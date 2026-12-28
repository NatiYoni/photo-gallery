import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PhotoNumbers } from '@gallery/shared';
import { allRows, internalRoutes, must } from '@gallery/server';
import type { PhotoDeps, PhotoRow } from './photos';

const albumList = z.object({ albumIds: z.array(z.uuid()) });
type NumbersRow = Pick<PhotoRow, 'id' | 'thumb_path' | 'bytes' | 'created_at'> & Pick<PhotoNumbers, 'likes' | 'dislikes' | 'comments'>;
type IdParams = { Params: { id: string } };

/** Implements PhotosApi for the album and report services. */
export function photoInternalRoutes(app: FastifyInstance, { db, serviceToken }: PhotoDeps) {
  const forEach = async <T>(albumIds: string[], answer: (albumId: string) => Promise<T>) =>
    Object.fromEntries(await Promise.all(albumIds.map(async (id) => [id, await answer(id)] as const)));

  /** Reads the view that counts the likes, dislikes and comments of every photo. */
  const numbersOf = (albumId: string) =>
    allRows<NumbersRow>((from, to) =>
      db.from('photo_numbers').select('*', { count: 'exact' }).eq('album_id', albumId).order('created_at', { ascending: false }).order('id').range(from, to),
    );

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
        const rows = await numbersOf(albumId);
        const sum = (key: 'bytes' | 'likes' | 'dislikes' | 'comments') => rows.reduce((total, row) => total + row[key], 0);
        return { photos: rows.length, bytes: sum('bytes'), likes: sum('likes'), dislikes: sum('dislikes'), comments: sum('comments') };
      }),
    );

    internal.get<IdParams>('/internal/albums/:id/photo-numbers', async (req): Promise<PhotoNumbers[]> => {
      const rows = await numbersOf(req.params.id);
      return Promise.all(
        rows.map(async ({ id, thumb_path, created_at, likes, dislikes, comments }) => ({
          photoId: id,
          thumbUrl: thumb_path ? ((await db.storage.from('thumbnails').createSignedUrl(thumb_path, 3600)).data?.signedUrl ?? null) : null,
          created_at,
          likes,
          dislikes,
          comments,
        })),
      );
    });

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
