import type { FastifyInstance } from 'fastify';
import { reactionInput, type Reactions } from '@gallery/shared';
import { HttpError, requireUser, viewableAlbum, type User } from '@gallery/server';
import { findPhoto, type PhotoDeps } from './photos';

type IdParams = { Params: { id: string } };

/** Likes and dislikes, for photos in public albums only. */
export function reactionRoutes(app: FastifyInstance, deps: PhotoDeps) {
  const { db } = deps;

  async function reactionsOf(photoId: string, user: User | null): Promise<Omit<Reactions, 'allowed'>> {
    const count = async (value: 'like' | 'dislike') => {
      const { count: total, error } = await db
        .from('reactions')
        .select('*', { count: 'exact', head: true })
        .eq('photo_id', photoId)
        .eq('value', value);
      if (error || total === null) throw new Error(`Could not count ${value}s: ${error?.message ?? 'no count'}`);
      return total;
    };
    const own = async () => {
      if (!user) return null;
      const { data, error } = await db.from('reactions').select('value').eq('photo_id', photoId).eq('user_id', user.id).maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.value as Reactions['mine'] | undefined) ?? null;
    };
    const [likes, dislikes, mine] = await Promise.all([count('like'), count('dislike'), own()]);
    return { likes, dislikes, mine };
  }

  app.get<IdParams>('/photos/:id/reactions', async (req): Promise<Reactions> => {
    const photo = await findPhoto(deps, req.params.id);
    const { album, user } = await viewableAlbum(deps, req, photo.album_id, photo.id);
    return { allowed: album.visibility === 'public', ...(await reactionsOf(photo.id, user)) };
  });

  app.post<IdParams>('/photos/:id/reactions', async (req): Promise<Reactions> => {
    const user = await requireUser(deps, req);
    const photo = await findPhoto(deps, req.params.id);
    const { album } = await viewableAlbum(deps, req, photo.album_id, photo.id);
    if (album.visibility !== 'public') throw new HttpError(403, 'Only photos in public albums can be liked');
    const { value } = reactionInput.parse(req.body);
    const { error } =
      value === null
        ? await db.from('reactions').delete().eq('photo_id', photo.id).eq('user_id', user.id)
        : await db.from('reactions').upsert({ photo_id: photo.id, user_id: user.id, value });
    if (error) throw new Error(error.message);
    return { allowed: true, ...(await reactionsOf(photo.id, user)) };
  });
}
