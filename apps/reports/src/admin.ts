import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { roleInput, type AdminAlbum, type AdminUser } from '@gallery/shared';
import { HttpError, requireAdmin, requireUser, toUser, type User } from '@gallery/server';
import type { ReportDeps } from './reports';

export function adminRoutes(app: FastifyInstance, deps: ReportDeps) {
  async function allUsers(): Promise<(User & { email: string | null })[]> {
    const found: (User & { email: string | null })[] = [];
    for (let page = 1; ; page++) {
      const { data, error } = await deps.db.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw new Error(error.message);
      found.push(...data.users.map((u) => ({ ...toUser(u), email: u.email ?? null })));
      if (data.users.length < 1000) return found;
    }
  }

  // Controls the visibility of the Admin link. Access is enforced by requireAdmin.
  app.get('/me', async (req) => requireUser(deps, req));

  app.get('/admin/users', async (req): Promise<AdminUser[]> => {
    await requireAdmin(deps, req);
    const [users, albums] = await Promise.all([allUsers(), deps.albums.list({})]);
    const count = new Map<string, number>();
    for (const { owner_id } of albums) count.set(owner_id, (count.get(owner_id) ?? 0) + 1);
    return users
      .map((u) => ({ ...u, albums: count.get(u.id) ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  });

  app.patch<{ Params: { id: string } }>('/admin/users/:id', async (req) => {
    const admin = await requireAdmin(deps, req);
    const id = z.uuid().parse(req.params.id);
    const { role } = roleInput.parse(req.body);
    // Prevents the last admin from removing their own access.
    if (id === admin.id) throw new HttpError(409, 'You cannot change your own role');
    const { error } = await deps.db.auth.admin.updateUserById(id, { app_metadata: { role } });
    if (error?.status === 404) throw new HttpError(404, 'Not found');
    if (error) throw new Error(error.message);
    return { id, role };
  });

  // Read only. Admins change and delete albums through the regular album routes.
  app.get('/admin/albums', async (req): Promise<AdminAlbum[]> => {
    await requireAdmin(deps, req);
    const [users, albums] = await Promise.all([allUsers(), deps.albums.list({})]);
    const names = new Map(users.map((u) => [u.id, u.name]));
    return albums.map(({ id, title, category, visibility, created_at, owner_id }) => ({
      id,
      title,
      category,
      visibility,
      created_at,
      ownerName: names.get(owner_id) ?? 'User',
    }));
  });
}
