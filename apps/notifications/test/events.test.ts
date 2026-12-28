import { describe, expect, it, vi } from 'vitest';
import { ADMIN, ALBUM, GUEST, OWNER, PHOTO, as, fakeDb } from '@gallery/server/testing';
import { buildNotifications } from '../src/app';
import { handleEvent, messageFor, type NotificationDeps } from '../src/events';

function setup(answer?: Parameters<typeof fakeDb>[0], extra: Partial<NotificationDeps> = {}) {
  const { db, made } = fakeDb(answer);
  const deps = { db, push: vi.fn(), sendMail: async () => {}, ...extra };
  return { deps, made };
}

describe('events are not lost', () => {
  const event = { type: 'photo.processed', photoId: PHOTO, albumId: ALBUM, ownerId: OWNER };
  it('throws when the notification is not saved, so the queue keeps the event', async () => {
    const { deps } = setup(({ path }) => (path === '/notifications' ? { status: 500, body: { message: 'down' } } : undefined));
    await expect(handleEvent(deps, event)).rejects.toThrow('down');
  });
  it('does not throw for an e-mail problem, so nobody is notified twice', async () => {
    const { deps, made } = setup(({ path }) => (path.startsWith('/admin/users') ? { body: { id: OWNER, email: 'a@example.com' } } : undefined), {
      sendMail: () => Promise.reject(new Error('mail')),
    });
    await handleEvent(deps, event);
    expect(made('/notifications')).toHaveLength(1);
  });
});

describe('clearing notifications', () => {
  it('deletes only what this user has read', async () => {
    const { db, made } = fakeDb();
    const res = await buildNotifications({ db }).inject({ method: 'DELETE', url: '/notifications', headers: as(OWNER) });
    expect(res.statusCode).toBe(204);
    expect(Object.fromEntries(made('/notifications', 'DELETE')[0]!.query)).toEqual({ user_id: `eq.${OWNER}`, read: 'eq.true' });
  });
});

describe('who is told what', () => {
  const about = { albumId: ALBUM, ownerId: OWNER, albumTitle: 'Trip' };
  const comment = { type: 'comment.created' as const, commentId: PHOTO, photoId: PHOTO, ...about };
  const share = { type: 'share.created' as const, shareId: PHOTO, ...about };

  it('saves and pushes a notification for the album owner', async () => {
    const { deps, made } = setup();
    await handleEvent(deps, { ...comment, actorId: GUEST });
    const saved = { user_id: OWNER, type: 'comment.created', message: 'New comment in "Trip"' };
    expect(JSON.parse(made('/notifications')[0]!.body)).toEqual(saved);
    expect(deps.push).toHaveBeenCalledExactlyOnceWith(OWNER, expect.objectContaining(saved));
  });
  it('says nothing about what the owner did themselves', async () => {
    const { deps, made } = setup();
    await handleEvent(deps, { ...comment, actorId: OWNER });
    await handleEvent(deps, { ...share, actorId: OWNER });
    expect(made('/notifications')).toHaveLength(0);
  });
  it('tells the owner about an admin link and an opened link', () => {
    expect(messageFor({ ...share, actorId: ADMIN })).toMatch(/admin created/);
    const opened = { type: 'share.opened' as const, shareId: PHOTO, ...about };
    expect(messageFor({ ...opened, visitorName: null })).toBe('Someone opened your share link for "Trip"');
    expect(messageFor({ ...opened, visitorName: 'Abebe' })).toBe('Abebe opened your share link for "Trip"');
  });
  it('refuses an event that breaks the contract', async () => {
    await expect(handleEvent(setup().deps, { type: 'comment.created' })).rejects.toThrow();
  });
});
