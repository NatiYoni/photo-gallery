import { describe, expect, it, vi } from 'vitest';
import { keepWhenQueueIsDown, sendPending } from '../src';
import { ALBUM, OWNER, PHOTO, fakeDb } from '../testing/fake-db';

describe('events while Redis is down', () => {
  const event = { type: 'photo.processed' as const, photoId: PHOTO, albumId: ALBUM, ownerId: OWNER };
  const down = () => Promise.reject(new Error('Redis is down'));
  const waiting = ({ path, method }: { path: string; method: string }) =>
    path === '/pending_events' && method === 'GET' ? { body: [{ id: 1, event }, { id: 2, event }] } : undefined;

  it('are saved in the database, and only then', async () => {
    const { db, made } = fakeDb();
    await keepWhenQueueIsDown(db, async () => {})(event);
    expect(made('/pending_events')).toHaveLength(0);
    await keepWhenQueueIsDown(db, down)(event);
    expect(JSON.parse(made('/pending_events')[0]!.body)).toEqual({ event });
  });
  it('are reported as lost when the database refuses them too', async () => {
    const { db } = fakeDb(({ path }) => (path === '/pending_events' ? { status: 500, body: { message: 'down' } } : undefined));
    await expect(keepWhenQueueIsDown(db, down)(event)).rejects.toThrow('not saved');
  });
  it('are sent when Redis is back, and deleted only after that', async () => {
    const { db, made } = fakeDb(waiting);
    const deleted = () => made('/pending_events', 'DELETE').map((c) => c.query.get('id'));
    const publish = vi.fn(async () => {}).mockResolvedValueOnce().mockRejectedValueOnce(new Error('Redis is down'));
    await expect(sendPending(db, publish)).rejects.toThrow('Redis is down');
    expect(deleted()).toEqual(['eq.1']);
    await sendPending(db, publish);
    expect(deleted()).toEqual(['eq.1', 'eq.1', 'eq.2']);
  });
});
