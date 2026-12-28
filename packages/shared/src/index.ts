import { z } from 'zod';

export const CATEGORIES = ['exhibition', 'wedding', 'friends', 'individual', 'group'] as const;
export type Category = (typeof CATEGORIES)[number];
export type Visibility = 'private' | 'public';
export type Role = 'owner' | 'admin';

export interface Album {
  id: string;
  owner_id: string;
  title: string;
  category: Category;
  visibility: Visibility;
  face_grouping: boolean;
  created_at: string;
  coverUrl?: string | null;
}

export interface Photo {
  id: string;
  album_id: string;
  status: 'processing' | 'ready' | 'failed';
  bytes: number;
  created_at: string;
  thumbUrl: string | null;
  previewUrl: string | null;
}

export interface Comment {
  id: string;
  photo_id: string;
  author_name: string;
  body: string;
  created_at: string;
  /** True when the user who asked wrote it, so the page knows where to offer Edit and Delete. */
  mine: boolean;
}

/** Likes and dislikes of one photo. `allowed` is false for photos in private albums. */
export interface Reactions {
  allowed: boolean;
  likes: number;
  dislikes: number;
  mine: 'like' | 'dislike' | null;
}

export interface Notification {
  id: string;
  type: GalleryEvent['type'];
  message: string;
  read: boolean;
  created_at: string;
}

export interface ShareLink {
  id: string;
  album_id: string;
  /** Set when the link opens one photo instead of the whole album. */
  photo_id: string | null;
  token: string;
  expires_at: string | null;
  revoked: boolean;
}

export interface ReportRow {
  albumId: string;
  title: string;
  category: Category;
  photos: number;
  views: number;
  downloads: number;
  likes: number;
  dislikes: number;
  comments: number;
  storageBytes: number;
}

/** One photo in the report of an album. */
export interface PhotoNumbers {
  photoId: string;
  thumbUrl: string | null;
  created_at: string;
  likes: number;
  dislikes: number;
  comments: number;
}

export interface AdminUser {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  albums: number;
}

export interface AdminAlbum {
  id: string;
  title: string;
  category: Category;
  visibility: Visibility;
  created_at: string;
  ownerName: string;
}

export interface FaceGroup {
  id: number;
  photoIds: string[];
}

export const albumInput = z.object({
  title: z.string().trim().min(1).max(80),
  category: z.enum(CATEGORIES),
  visibility: z.enum(['private', 'public']).default('private'),
  face_grouping: z.boolean().default(false),
});
export const albumPatch = z
  .object({
    title: z.string().trim().min(1).max(80),
    category: z.enum(CATEGORIES),
    visibility: z.enum(['private', 'public']),
    face_grouping: z.boolean(),
  })
  .partial();
export const shareInput = z.object({
  expiresInHours: z.number().int().positive().max(24 * 365).nullable(),
  photoId: z.uuid().nullable().default(null),
});
/** Links to private albums end after a day at the latest. */
export const PRIVATE_LINK_HOURS = 24;
export const roleInput = z.object({ role: z.enum(['owner', 'admin']) });
export const commentInput = z.object({ body: z.string().trim().min(1).max(500) });

/** Null takes the reaction back. */
export const reactionInput = z.object({ value: z.enum(['like', 'dislike']).nullable() });

/* Events: see docs/asyncapi.yaml */
export const PHOTO_QUEUE = 'photo-process';
export const EVENTS_QUEUE = 'gallery.events';
export const USAGE_QUEUE = 'gallery.usage';

export const photoJob = z.object({ photoId: z.uuid() });

/**
 * What happened, never what to do about it. The notification service decides who is told.
 * ownerId is the album owner, actorId is the user who did it.
 */
const aboutAlbum = { albumId: z.uuid(), ownerId: z.uuid() };
export const galleryEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('photo.processed'), photoId: z.uuid(), ...aboutAlbum }),
  z.object({ type: z.literal('photo.failed'), photoId: z.uuid(), ...aboutAlbum }),
  z.object({
    type: z.literal('comment.created'),
    commentId: z.uuid(),
    photoId: z.uuid(),
    actorId: z.uuid(),
    albumTitle: z.string(),
    ...aboutAlbum,
  }),
  z.object({ type: z.literal('share.created'), shareId: z.uuid(), actorId: z.uuid(), albumTitle: z.string(), ...aboutAlbum }),
  // visitorName is null for guests without an account. Only sent when the visitor is not the owner.
  // The default accepts events that were waiting in the queue before this field existed.
  z.object({
    type: z.literal('share.opened'),
    shareId: z.uuid(),
    visitorName: z.string().nullable().default(null),
    albumTitle: z.string(),
    ...aboutAlbum,
  }),
]);
export type GalleryEvent = z.infer<typeof galleryEvent>;

/** For the report service, which keeps the numbers. `at` is when it happened, because an event can wait in the queue. */
export const usageEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('album.viewed'), albumId: z.uuid(), at: z.iso.datetime() }),
  z.object({ type: z.literal('photo.downloaded'), albumId: z.uuid(), at: z.iso.datetime() }),
  z.object({ type: z.literal('album.deleted'), albumId: z.uuid(), at: z.iso.datetime() }),
]);
export type UsageEvent = z.infer<typeof usageEvent>;

/* Access rule: one place, used by every read route. */
export interface AccessRequest {
  album: Pick<Album, 'id' | 'owner_id' | 'visibility'>;
  userId?: string | undefined;
  role?: Role | undefined;
  link?: { album_id: string; photo_id: string | null; expires_at: string | null; revoked: boolean } | undefined;
  /** The photo that is asked for. Without it the request is about the whole album. */
  photoId?: string | undefined;
  now?: Date;
}

export function isLinkActive(
  link: { expires_at: string | null; revoked: boolean },
  now: Date = new Date(),
): boolean {
  return !link.revoked && (link.expires_at === null || new Date(link.expires_at) > now);
}

export function canViewAlbum({ album, userId, role, link, photoId, now }: AccessRequest): boolean {
  if (album.visibility === 'public') return true;
  if (userId !== undefined && (album.owner_id === userId || role === 'admin')) return true;
  if (link === undefined || link.album_id !== album.id || !isLinkActive(link, now)) return false;
  return link.photo_id === null || link.photo_id === photoId;
}

export function canManageAlbum(album: Pick<Album, 'owner_id'>, userId: string, role: Role): boolean {
  return album.owner_id === userId || role === 'admin';
}

/* Face grouping: greedy clustering on cosine distance. */
export function cosineDistance(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 1 : 1 - dot / Math.sqrt(na * nb);
}

export function groupFaces(
  faces: ReadonlyArray<{ photoId: string; embedding: number[] }>,
  threshold = 0.6,
): FaceGroup[] {
  const groups: { seed: number[]; photoIds: Set<string> }[] = [];
  for (const face of faces) {
    const match = groups.find((g) => cosineDistance(g.seed, face.embedding) <= threshold);
    if (match) match.photoIds.add(face.photoId);
    else groups.push({ seed: face.embedding, photoIds: new Set([face.photoId]) });
  }
  return groups
    .map((g, i) => ({ id: i + 1, photoIds: [...g.photoIds] }))
    .sort((a, b) => b.photoIds.length - a.photoIds.length);
}
