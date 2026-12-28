import type { FastifyInstance } from 'fastify';
import { groupFaces } from '@gallery/shared';
import { manageableAlbum, must, type AccessDeps } from '@gallery/server';

export function faceRoutes(app: FastifyInstance, deps: AccessDeps) {
  app.get<{ Params: { id: string } }>('/albums/:id/face-groups', async (req) => {
    const { album } = await manageableAlbum(deps, req, req.params.id);
    const rows = must(
      await deps.db.from('faces').select('photo_id, embedding').eq('album_id', album.id).limit(1000),
    ) as { photo_id: string; embedding: string }[];
    return groupFaces(rows.map((r) => ({ photoId: r.photo_id, embedding: JSON.parse(r.embedding) as number[] })));
  });
}
