import type { FastifyInstance } from 'fastify';
import { commentInput, type Comment } from '@gallery/shared';
import { HttpError, must, requireUser, viewableAlbum } from '@gallery/server';
import { findPhoto, type PhotoDeps } from './photos';

type CommentParams = { Params: { id: string; commentId: string } };

export function commentRoutes(app: FastifyInstance, deps: PhotoDeps) {
  app.get<{ Params: { id: string } }>('/photos/:id/comments', async (req) => {
    const photo = await findPhoto(deps, req.params.id);
    const { user } = await viewableAlbum(deps, req, photo.album_id, photo.id);
    const rows = must(
      await deps.db
        .from('comments')
        .select('id, photo_id, author_id, author_name, body, created_at')
        .eq('photo_id', photo.id)
        .order('created_at'),
    ) as (Omit<Comment, 'mine'> & { author_id: string })[];
    return rows.map(({ author_id, ...c }): Comment => ({ ...c, mine: author_id === user?.id }));
  });

  app.post<{ Params: { id: string } }>('/photos/:id/comments', async (req, reply) => {
    const user = await requireUser(deps, req);
    const photo = await findPhoto(deps, req.params.id);
    const { album } = await viewableAlbum(deps, req, photo.album_id, photo.id);
    const { body } = commentInput.parse(req.body);
    const comment = must(
      await deps.db.from('comments').insert({ photo_id: photo.id, author_id: user.id, author_name: user.name, body }).select().single(),
    ) as { id: string };
    // The comment is saved, so a queue error must not fail the request.
    await deps
      .publish({
        type: 'comment.created',
        commentId: comment.id,
        photoId: photo.id,
        albumId: album.id,
        ownerId: album.owner_id,
        actorId: user.id,
        albumTitle: album.title,
      })
      .catch((error) => req.log.error(error));
    return reply.code(201).send(comment);
  });

  // Filtering by author makes another user's comment answer 404, like a missing one.
  app.patch<CommentParams>('/photos/:id/comments/:commentId', async (req) => {
    const user = await requireUser(deps, req);
    const photo = await findPhoto(deps, req.params.id);
    await viewableAlbum(deps, req, photo.album_id, photo.id);
    const { body } = commentInput.parse(req.body);
    return must(
      await deps.db
        .from('comments')
        .update({ body })
        .eq('id', req.params.commentId)
        .eq('photo_id', photo.id)
        .eq('author_id', user.id)
        .select('id, photo_id, body, created_at')
        .maybeSingle(),
    );
  });

  // No album check: authors can delete their comments even after losing access to the album.
  app.delete<CommentParams>('/photos/:id/comments/:commentId', async (req, reply) => {
    const user = await requireUser(deps, req);
    const deleted = must(
      await deps.db
        .from('comments')
        .delete()
        .eq('id', req.params.commentId)
        .eq('photo_id', req.params.id)
        .eq('author_id', user.id)
        .select('id'),
    );
    if (deleted.length === 0) throw new HttpError(404, 'Not found');
    return reply.code(204).send();
  });
}
