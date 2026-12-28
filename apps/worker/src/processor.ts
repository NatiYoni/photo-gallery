import type { SupabaseClient } from '@supabase/supabase-js';
import { Worker, type ConnectionOptions } from 'bullmq';
import { PHOTO_QUEUE, photoJob } from '@gallery/shared';
import { env, must, type AccessDeps, type Publish } from '@gallery/server';
import { derivatives } from './image';

/** The worker belongs to the photo component and uses the same database schema as the photo service. */
export interface WorkerDeps extends AccessDeps {
  publish: Publish;
}

async function loadPhoto(db: SupabaseClient, photoId: string) {
  return must(await db.from('photos').select('id, album_id, owner_id, original_path').eq('id', photoId).single()) as {
    id: string;
    album_id: string;
    owner_id: string;
    original_path: string;
  };
}

async function detectFaces({ db, albums }: WorkerDeps, photoId: string, albumId: string, image: Buffer) {
  const wanted = async () => (await albums.find(albumId))?.album.face_grouping === true;
  if (!(await wanted())) return;
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(image)], { type: 'image/webp' }), 'photo.webp');
  const res = await fetch(`${env('FACE_URL')}/detect`, {
    method: 'POST',
    headers: { 'x-service-token': env('FACE_SERVICE_TOKEN') },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Face service returned ${res.status}`);
  const { faces } = (await res.json()) as { faces: { embedding: number[] }[] };
  await db.from('faces').delete().eq('photo_id', photoId); // safe on retry
  // Checked again because face grouping may have been turned off during detection.
  if (faces.length === 0 || !(await wanted())) return;
  const { error } = await db.from('faces').insert(
    faces.map((f) => ({ photo_id: photoId, album_id: albumId, embedding: JSON.stringify(f.embedding) })),
  );
  if (error) throw new Error(error.message);
}

/** Consumes the photo queue, creates the derived images and publishes the result as an event. */
export function processPhotos(deps: WorkerDeps, connection: ConnectionOptions, prefix?: string) {
  const { db, publish } = deps;
  const worker = new Worker(
    PHOTO_QUEUE,
    async (job) => {
      const photo = await loadPhoto(db, photoJob.parse(job.data).photoId);
      const original = await db.storage.from('originals').download(photo.original_path);
      if (original.error) throw new Error(original.error.message);
      const { thumb, preview } = await derivatives(Buffer.from(await original.data.arrayBuffer()));

      const paths = { thumb_path: `${photo.album_id}/${photo.id}-thumb.webp`, preview_path: `${photo.album_id}/${photo.id}-preview.webp` };
      for (const [path, body] of [[paths.thumb_path, thumb], [paths.preview_path, preview]] as const) {
        const { error } = await db.storage.from('thumbnails').upload(path, body, { contentType: 'image/webp', upsert: true });
        if (error) throw new Error(error.message);
      }
      const { error } = await db.from('photos').update({ ...paths, status: 'ready' }).eq('id', photo.id);
      if (error) throw new Error(error.message);

      // Face grouping is optional, so its errors do not fail the photo.
      await detectFaces(deps, photo.id, photo.album_id, preview).catch(console.error);

      await publish({ type: 'photo.processed', photoId: photo.id, albumId: photo.album_id, ownerId: photo.owner_id });
    },
    { connection, concurrency: 2, ...(prefix ? { prefix } : {}) },
  );

  // Awaited on shutdown, so that every failed photo gets its final status.
  const failures = new Set<Promise<void>>();

  worker.on('failed', (job, err) => {
    console.error(err);
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    const failure = (async () => {
      const photo = await loadPhoto(db, photoJob.parse(job.data).photoId);
      await db.from('photos').update({ status: 'failed' }).eq('id', photo.id);
      await publish({ type: 'photo.failed', photoId: photo.id, albumId: photo.album_id, ownerId: photo.owner_id });
    })().catch(console.error);
    failures.add(failure);
    void failure.finally(() => failures.delete(failure));
  });

  return {
    close: async () => {
      await worker.close();
      await Promise.all(failures);
    },
  };
}
