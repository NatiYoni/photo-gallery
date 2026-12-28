import { describe, expect, it } from 'vitest';
import { canViewAlbum, galleryEvent, groupFaces } from './index';

const album = { id: 'a1', owner_id: 'u1', visibility: 'private' as const };
const now = new Date('2026-01-10T00:00:00Z');
const link = { album_id: 'a1', photo_id: null, expires_at: '2026-01-11T00:00:00Z', revoked: false };

describe('canViewAlbum', () => {
  it('blocks strangers from private albums', () => {
    expect(canViewAlbum({ album })).toBe(false);
    expect(canViewAlbum({ album, userId: 'u2', role: 'owner' })).toBe(false);
  });
  it('allows owner, admin and public', () => {
    expect(canViewAlbum({ album, userId: 'u1' })).toBe(true);
    expect(canViewAlbum({ album, userId: 'u2', role: 'admin' })).toBe(true);
    expect(canViewAlbum({ album: { ...album, visibility: 'public' } })).toBe(true);
  });
  it('opens only one photo with a link to that photo', () => {
    const one = { ...link, photo_id: 'p1' };
    expect(canViewAlbum({ album, link: one, photoId: 'p1', now })).toBe(true);
    expect(canViewAlbum({ album, link: one, photoId: 'p2', now })).toBe(false);
    expect(canViewAlbum({ album, link: one, now })).toBe(false);
  });
  it('honours link expiry, revocation and album id', () => {
    expect(canViewAlbum({ album, link, now })).toBe(true);
    expect(canViewAlbum({ album, link, now: new Date('2026-02-01') })).toBe(false);
    expect(canViewAlbum({ album, link: { ...link, revoked: true }, now })).toBe(false);
    expect(canViewAlbum({ album, link: { ...link, album_id: 'a2' }, now })).toBe(false);
  });
});

describe('groupFaces', () => {
  it('groups similar embeddings and separates different ones', () => {
    const groups = groupFaces([
      { photoId: 'p1', embedding: [1, 0] },
      { photoId: 'p2', embedding: [0.95, 0.05] },
      { photoId: 'p3', embedding: [0, 1] },
    ]);
    expect(groups.map((g) => g.photoIds)).toEqual([['p1', 'p2'], ['p3']]);
  });
});

describe('event contract', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  it('rejects a payload with a bad id', () => {
    const bad = { type: 'photo.processed', photoId: 'x', albumId: 'y', ownerId: 'z' };
    expect(galleryEvent.safeParse(bad).success).toBe(false);
  });
  it('requires the fields of its own type', () => {
    const comment = { type: 'comment.created', photoId: id, albumId: id, ownerId: id };
    expect(galleryEvent.safeParse(comment).success).toBe(false);
    expect(galleryEvent.safeParse({ ...comment, commentId: id, actorId: id, albumTitle: 'Trip' }).success).toBe(true);
  });
});
