// Checks a running gallery from the outside, with your real Supabase project.
// Run it with `npm run smoke` while `docker compose up` (or `npm run dev`) is running.
// It creates three test accounts and one album, and deletes them again at the end.
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { io } from 'socket.io-client';
import type { Notification } from '@gallery/shared';
import { env } from '@gallery/server';

const API = process.env.API_URL ?? 'http://localhost:3000';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), options);
const run = randomBytes(4).toString('hex');
const created: string[] = [];
let albumId = '';

function check(name: string, ok: boolean, detail: unknown = '') {
  if (!ok) throw new Error(`${name} ${detail === '' ? '' : JSON.stringify(detail)}`);
  console.log(`ok  ${name}`);
}

async function account(name: string) {
  const email = `smoke-${name}-${run}@example.com`;
  const password = randomBytes(16).toString('hex');
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
  if (error) throw error;
  created.push(data.user.id);
  const client = createClient(env('SUPABASE_URL'), env('SUPABASE_PUBLISHABLE_KEY'), options);
  const session = await client.auth.signInWithPassword({ email, password });
  if (session.error) throw session.error;
  return { id: data.user.id, token: session.data.session.access_token };
}

async function call(method: string, path: string, token?: string, body?: object) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  const json = res.headers.get('content-type')?.includes('json') && text ? (JSON.parse(text) as never) : (undefined as never);
  return { status: res.status, json: json as any };
}

async function main() {
  const [owner, friend, boss] = await Promise.all(['owner', 'friend', 'admin'].map(account));
  if (!owner || !friend || !boss) throw new Error('No accounts');

  const received: Notification[] = [];
  const socket = io(API, { auth: { token: owner.token } });
  socket.on('notification', (n: Notification) => received.push(n));
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  check('live connection through the gateway', true);
  const alert = async (type: Notification['type']) => {
    for (let i = 0; i < 100; i++) {
      if (received.some((n) => n.type === type)) return check(`live notification: ${type}`, true);
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`No ${type} notification after 20 seconds`);
  };

  const album = await call('POST', '/albums', owner.token, { title: `Smoke ${run}`, category: 'friends', visibility: 'private' });
  check('create album', album.status === 201, album);
  albumId = album.json.id;
  check('a stranger cannot see the private album', (await call('GET', `/albums/${albumId}`, friend.token)).status === 404);

  const image = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#3a7' } }).jpeg().toBuffer();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'photo.jpg');
  const upload = await call('POST', `/albums/${albumId}/photos`, owner.token, form);
  check('upload photo', upload.status === 202, upload);
  await alert('photo.processed');
  const [photo] = (await call('GET', `/albums/${albumId}/photos`, owner.token)).json;
  check('photo is ready', photo.status === 'ready', photo);
  check('thumbnail can be opened', (await fetch(photo.thumbUrl)).ok, photo.thumbUrl);

  const share = await call('POST', `/albums/${albumId}/shares`, owner.token, { expiresInHours: 1 });
  check('create share link', share.status === 201, share);
  const opened = await call('GET', `/shared/${share.json.token}`);
  check('a guest opens the share link', opened.json?.albumId === albumId, opened);
  await alert('share.opened');

  check('make album public', (await call('PATCH', `/albums/${albumId}`, owner.token, { visibility: 'public' })).status === 200);
  const comment = await call('POST', `/photos/${photo.id}/comments`, friend.token, { body: 'Nice' });
  check('a friend comments', comment.status === 201, comment);
  const commentUrl = `/photos/${photo.id}/comments/${comment.json.id}`;
  check('nobody else can change that comment', (await call('PATCH', commentUrl, owner.token, { body: 'Bad' })).status === 404);
  check('the friend edits it', (await call('PATCH', commentUrl, friend.token, { body: 'Great' })).status === 200);
  await alert('comment.created');
  check('the owner comments', (await call('POST', `/photos/${photo.id}/comments`, owner.token, { body: 'Thanks' })).status === 201);

  check('admin pages refuse a normal user', (await call('GET', '/admin/users', owner.token)).status === 403);
  const promote = await admin.auth.admin.updateUserById(boss.id, { app_metadata: { role: 'admin' } });
  if (promote.error) throw promote.error;
  const users = await call('GET', '/admin/users', boss.token);
  check('an admin sees all users', users.json?.some?.((u: { id: string; albums: number }) => u.id === owner.id && u.albums === 1), users);
  const all = await call('GET', '/admin/albums', boss.token);
  check('an admin sees all albums', all.json?.some?.((a: { id: string }) => a.id === albumId), all);
  check('an admin changes a role', (await call('PATCH', `/admin/users/${friend.id}`, boss.token, { role: 'admin' })).status === 200);
  check('an admin creates a share link', (await call('POST', `/albums/${albumId}/shares`, boss.token, { expiresInHours: 1 })).status === 201);
  await alert('share.created');

  check('download', (await call('GET', `/photos/${photo.id}/download`, friend.token)).status === 200);
  let report = await call('GET', '/reports', owner.token);
  // The number arrives through a queue, so it can take a moment.
  for (let i = 0; i < 25 && report.json?.[0]?.downloads !== 1; i++) {
    await new Promise((r) => setTimeout(r, 200));
    report = await call('GET', '/reports', owner.token);
  }
  check('report counts the download', report.json?.[0]?.downloads === 1 && report.json[0].photos === 1, report);
  for (const format of ['pdf', 'xlsx']) {
    check(`export ${format}`, (await call('GET', `/reports/export?format=${format}`, owner.token)).status === 200);
  }
  check('one notification per event, none about the owner\'s own actions', received.length === 4, received.map((n) => n.type));
  check('the friend deletes the comment', (await call('DELETE', commentUrl, friend.token)).status === 204);
  check('mark alerts as read', (await call('POST', '/notifications/read', owner.token)).status === 204);
  check('clear read alerts', (await call('DELETE', '/notifications', owner.token)).status === 204);
  check('no alerts left', (await call('GET', '/notifications', owner.token)).json?.length === 0);
  check('services answer each other only with their token', (await call('GET', '/internal/albums', boss.token)).status === 404);
  check('delete album', (await call('DELETE', `/albums/${albumId}`, boss.token)).status === 204);
  albumId = '';
  socket.disconnect();
}

async function cleanUp() {
  if (albumId) {
    for (const bucket of ['originals', 'thumbnails']) {
      const { data } = await admin.storage.from(bucket).list(albumId);
      if (data?.length) await admin.storage.from(bucket).remove(data.map((f) => `${albumId}/${f.name}`));
    }
  }
  for (const id of created) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) console.error(`Could not delete test account ${id}: ${error.message}`);
  }
}

let failed = false;
try {
  await main();
  console.log('\nEverything works.');
} catch (error) {
  failed = true;
  console.error('\nFAILED:', error);
}
await cleanUp();
process.exit(failed ? 1 : 0);
