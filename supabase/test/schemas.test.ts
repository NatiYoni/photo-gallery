import { readdirSync, readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyDatabase, migrate } from './local-database';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const SCHEMAS = ['albums', 'notifications', 'photos', 'reports'];
let db: PGlite;

const rows = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows;
async function as(role: string, sql: string) {
  await db.exec(`set role ${role}; set test.uid = '${A}';`);
  try {
    return await rows(sql);
  } finally {
    await db.exec('reset role;');
  }
}

// A gallery that was already in use when 004 arrived.
beforeAll(async () => {
  db = await emptyDatabase();
  await migrate(db, 1, 3);
  await db.exec(`
    insert into auth.users (id, raw_app_meta_data, raw_user_meta_data) values
      ('${A}', '{"provider":"email"}', '{"name":"Abebe"}'), ('${B}', null, null);
    update public.profiles set role = 'admin' where id = '${A}';
    insert into public.albums (id, owner_id, title, category) values ('${A}', '${A}', 'Secret', 'wedding');
    insert into public.photos (id, album_id, original_path, bytes) values ('${A}', '${A}', 'a.jpg', 5);
    insert into public.share_links (album_id, token) values ('${A}', 'tok');
    insert into public.comments (photo_id, author_id, body) values ('${A}', '${B}', 'Nice');
    insert into public.notifications (user_id, type, message) values ('${A}', 'comment.created', 'Hi');
    insert into public.usage_events (album_id, kind) values ('${A}', 'view'), ('${A}', 'download');
    insert into public.faces (photo_id, album_id, embedding) select '${A}', '${A}', array_fill(0.5, array[512])::extensions.vector;
  `);
  await migrate(db, 4);
}, 60_000);

describe('moving an existing gallery to one schema per service', () => {
  it('keeps every row', async () => {
    expect(await rows('select title, owner_id from albums.albums')).toEqual([{ title: 'Secret', owner_id: A }]);
    expect(await rows('select token from albums.share_links')).toEqual([{ token: 'tok' }]);
    expect(await rows('select original_path, owner_id from photos.photos')).toEqual([{ original_path: 'a.jpg', owner_id: A }]);
    expect(await rows('select body, author_name from photos.comments')).toEqual([{ body: 'Nice', author_name: 'User' }]);
    expect(await rows('select photo_id from photos.faces')).toHaveLength(1);
    expect(await rows('select message from notifications.notifications')).toEqual([{ message: 'Hi' }]);
    expect(await rows('select kind from reports.usage_events order by id')).toEqual([{ kind: 'view' }, { kind: 'download' }]);
  });
  it('keeps names and roles, now in Supabase Auth', async () => {
    expect(await rows('select raw_app_meta_data app, raw_user_meta_data own from auth.users order by id')).toEqual([
      { app: { provider: 'email', role: 'admin' }, own: { name: 'Abebe' } },
      { app: { role: 'owner' }, own: { name: 'User' } },
    ]);
  });
  it('still lets new people sign up', async () => {
    await db.exec(`insert into auth.users (raw_user_meta_data) values ('{"name":"New"}')`);
  });
});

describe('who can reach the tables', () => {
  it('leaves nothing in the public schema', async () => {
    expect(await rows(`select tablename from pg_tables where schemaname = 'public'`)).toEqual([]);
  });
  it('turns on row level security everywhere, without any exception for users', async () => {
    expect(await rows(`select tablename from pg_tables where schemaname in ('${SCHEMAS.join("','")}') and not rowsecurity`)).toEqual([]);
    expect(await rows('select policyname from pg_policies')).toEqual([]);
  });
  it('refuses the browser, signed in or not, and accepts the services', async () => {
    for (const schema of SCHEMAS) {
      for (const { tablename } of await rows(`select tablename from pg_tables where schemaname = '${schema}' union select viewname from pg_views where schemaname = '${schema}'`)) {
        const read = `select * from ${schema}.${tablename as string}`;
        for (const role of ['anon', 'authenticated']) await expect(as(role, read)).rejects.toThrow(/permission denied/);
        await expect(as('service_role', read)).resolves.toBeInstanceOf(Array);
      }
    }
    await as('service_role', `insert into reports.usage_events (album_id, kind) values ('${A}', 'view') returning id`);
  });
});

describe('each service owns its data', () => {
  it('has no foreign key from one service to another', async () => {
    const between = await rows(`
      select conname from pg_constraint c
      join pg_class a on a.oid = c.conrelid join pg_class b on b.oid = c.confrelid
      where c.contype = 'f' and a.relnamespace <> b.relnamespace and b.relnamespace <> 'auth'::regnamespace`);
    expect(between).toEqual([]);
  });

  // The secret key could open every schema, so this test is what keeps the services apart.
  const programs: [folder: string, schema: string][] = [
    ['albums', 'albums'],
    ['photos', 'photos'],
    ['worker', 'photos'],
    ['notifications', 'notifications'],
    ['reports', 'reports'],
  ];
  it.each(programs)('%s opens only the schema "%s" and uses only tables in it', async (folder, schema) => {
    const own = (await rows(`select tablename from pg_tables where schemaname = '${schema}' union select viewname from pg_views where schemaname = '${schema}'`)).map((r) => r.tablename);
    const src = new URL(`../../apps/${folder}/src/`, import.meta.url);
    const code = readdirSync(src).map((file) => readFileSync(new URL(file, src), 'utf8')).join('\n');
    expect([...code.matchAll(/connectDb\((.*?)\)/g)].map((m) => m[1])).toEqual([`'${schema}'`]);
    expect(code).not.toMatch(/\.schema\(|createClient/);
    // storage.from('...') names a bucket, not a table.
    const used = [...code.matchAll(/(storage\s*)?\.from\(\s*'(\w+)'/g)].filter((m) => !m[1]).map((m) => m[2]);
    expect(used.length).toBeGreaterThan(0);
    for (const table of used) expect(own).toContain(table);
    // Files belong to the photo component as well.
    if (schema !== 'photos') expect(code).not.toMatch(/\.storage\b/);
  });
});
