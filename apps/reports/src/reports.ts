import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CATEGORIES, type ReportRow } from '@gallery/shared';
import { requireUser, type AlbumsApi, type Deps, type PhotosApi, type User } from '@gallery/server';
import { toPdf, toXlsx } from './export';

const filters = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  category: z.enum(CATEGORIES).optional(),
});

export interface ReportDeps extends Deps {
  albums: Pick<AlbumsApi, 'list'>;
  photos: Pick<PhotosApi, 'totals'>;
}

/** Combines albums (album service), sizes (photo service) and usage counts (own table). */
export async function buildReport(deps: ReportDeps, user: User, f: z.infer<typeof filters>): Promise<ReportRow[]> {
  const albums = await deps.albums.list({ owner: user.role === 'admin' ? undefined : user.id, category: f.category });
  if (albums.length === 0) return [];
  const totals = await deps.photos.totals(albums.map((a) => a.id));

  return Promise.all(
    albums.map(async (album) => {
      // Count queries are not affected by the 1000-row response limit.
      const count = async (kind: 'view' | 'download') => {
        let q = deps.db
          .from('usage_events')
          .select('*', { count: 'exact', head: true })
          .eq('album_id', album.id)
          .eq('kind', kind);
        if (f.from) q = q.gte('created_at', f.from);
        if (f.to) q = q.lte('created_at', `${f.to}T23:59:59.999Z`);
        const { count: total, error } = await q;
        if (error || total === null) throw new Error(`Could not count ${kind}s: ${error?.message ?? 'no count'}`);
        return total;
      };
      const size = totals[album.id];
      if (!size) throw new Error(`The photo service sent no totals for album ${album.id}`);
      return {
        albumId: album.id,
        title: album.title,
        category: album.category,
        photos: size.photos,
        views: await count('view'),
        downloads: await count('download'),
        storageBytes: size.bytes,
      };
    }),
  );
}

export function reportRoutes(app: FastifyInstance, deps: ReportDeps) {
  app.get('/reports', async (req) => {
    const user = await requireUser(deps, req);
    return buildReport(deps, user, filters.parse(req.query));
  });

  app.get('/reports/export', async (req, reply) => {
    const user = await requireUser(deps, req);
    const q = filters.extend({ format: z.enum(['pdf', 'xlsx']) }).parse(req.query);
    const rows = await buildReport(deps, user, q);
    const file = q.format === 'pdf' ? await toPdf(rows, q) : await toXlsx(rows, q);
    return reply
      .header(
        'content-type',
        q.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      .header('content-disposition', `attachment; filename="gallery-report.${q.format}"`)
      .send(file);
  });
}
