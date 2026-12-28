import type { FastifyInstance } from 'fastify';
import { must, requireUser, type Deps } from '@gallery/server';

export function notificationRoutes(app: FastifyInstance, deps: Deps) {
  app.get('/notifications', async (req) => {
    const user = await requireUser(deps, req);
    return must(
      await deps.db
        .from('notifications')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(30),
    );
  });

  app.post('/notifications/read', async (req, reply) => {
    const user = await requireUser(deps, req);
    await deps.db.from('notifications').update({ read: true }).eq('user_id', user.id);
    return reply.code(204).send();
  });

  // Read notifications only, so an alert that arrives during the request is kept.
  app.delete('/notifications', async (req, reply) => {
    const user = await requireUser(deps, req);
    const { error } = await deps.db.from('notifications').delete().eq('user_id', user.id).eq('read', true);
    if (error) throw new Error(error.message);
    return reply.code(204).send();
  });
}
