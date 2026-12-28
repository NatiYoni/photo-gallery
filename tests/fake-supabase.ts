// A small Supabase for the end-to-end test. The tables are real: a Postgres in memory with our
// migrations, used with the same role as the secret key. Login and files are only imitated.
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { emptyDatabase, migrate } from '../supabase/test/local-database';

const EXPOSED = ['albums', 'photos', 'notifications', 'reports'];
const OPERATORS: Record<string, string> = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' };
const name = (value: string) => {
  if (!/^\w+$/.test(value)) throw new Error(`Not supported in this test: ${value}`);
  return `"${value}"`;
};

export async function fakeSupabase() {
  const db = await emptyDatabase();
  await migrate(db);
  const files = new Map<string, Buffer>();
  return { db, files, fetch: answer(db, files) };
}

function answer(db: PGlite, files: Map<string, Buffer>): typeof fetch {
  return async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const [, api, , ...path] = url.pathname.split('/').map(decodeURIComponent);
    if (api === 'auth') return auth(db, req, path);
    if (api === 'storage') return storage(files, req, path);
    return tables(db, req, url, path[0]!);
  };
}

/** The access token is the user id. */
async function auth(db: PGlite, req: Request, path: string[]) {
  const users = async (where = '', values: unknown[] = []) =>
    (await db.query(`select id, email, coalesce(raw_app_meta_data, '{}') app_metadata, raw_user_meta_data user_metadata from auth.users ${where}`, values)).rows;
  if (path[0] === 'admin' && !path[2]) return Response.json({ users: await users() });
  const id = path[0] === 'admin' ? path[2] : req.headers.get('authorization')?.slice(7);
  if (req.method === 'PUT') {
    const { app_metadata } = (await req.json()) as { app_metadata: object };
    await db.query(`update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}') || $1::jsonb where id = $2`, [JSON.stringify(app_metadata), id]);
  }
  const [user] = await users('where id = $1', [id]);
  return user ? Response.json(user) : Response.json({ code: 'user_not_found', msg: 'User not found' }, { status: 404 });
}

async function storage(files: Map<string, Buffer>, req: Request, path: string[]) {
  const key = path.slice(1).join('/');
  if (key.startsWith('sign/')) return Response.json({ signedURL: `/signed/${key.slice(5)}` });
  if (req.method === 'DELETE') {
    const { prefixes } = (await req.json()) as { prefixes: string[] };
    for (const file of prefixes) files.delete(`${key}/${file}`);
    return Response.json([]);
  }
  if (req.method === 'GET') {
    const file = files.get(key);
    return file ? new Response(new Uint8Array(file)) : Response.json({ message: 'Object not found' }, { status: 400 });
  }
  const type = req.headers.get('content-type') ?? '';
  const sent = type.startsWith('multipart/') ? ([...(await req.formData()).values()].find((v) => typeof v !== 'string') as Blob) : await req.blob();
  files.set(key, Buffer.from(await sent.arrayBuffer()));
  return Response.json({ Key: key, Id: randomUUID() });
}

/** The part of the Supabase Data API that the services use, translated to SQL. */
async function tables(db: PGlite, req: Request, url: URL, table: string) {
  const schema = req.headers.get(['GET', 'HEAD'].includes(req.method) ? 'accept-profile' : 'content-profile') ?? 'public';
  if (!EXPOSED.includes(schema)) return Response.json({ code: 'PGRST106', message: `Invalid schema: ${schema}` }, { status: 406 });
  const target = `${name(schema)}.${name(table)}`;
  const query = url.searchParams;
  const prefer = req.headers.get('prefer') ?? '';
  const values: unknown[] = [];
  const value = (v: unknown) => `$${values.push(v)}`;

  const conditions = [...query]
    .filter(([key]) => !['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(key))
    .map(([column, test]) => {
      const [, operator, operand] = /^(\w+)\.(.*)$/s.exec(test)!;
      if (operator === 'is' && operand === 'null') return `${name(column)} is null`;
      return `${name(column)} ${OPERATORS[operator!]!} ${value(operand)}`;
    });
  const where = conditions.length > 0 ? `where ${conditions.join(' and ')}` : '';
  const columns = (query.get('select') ?? '*').split(',').map((c) => (c === '*' ? c : name(c))).join(', ');

  let sql: string;
  if (req.method === 'POST') {
    const body = [(await req.json()) as object].flat();
    const names = Object.keys(body[0]!).map(name);
    const given = names.join(', ');
    let conflict = '';
    if (prefer.includes('resolution=merge-duplicates')) {
      const key = await db.query<{ column: string }>(
        `select a.attname as column from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
         where i.indisprimary and i.indrelid = $1::regclass`,
        [target],
      );
      conflict = `on conflict (${key.rows.map((r) => name(r.column)).join(', ')}) do update set ${names.map((n) => `${n} = excluded.${n}`).join(', ')}`;
    }
    sql = `insert into ${target} (${given}) select ${given} from jsonb_populate_recordset(null::${target}, ${value(JSON.stringify(body))}::jsonb) ${conflict} returning ${columns}`;
  } else if (req.method === 'PATCH') {
    const body = (await req.json()) as object;
    const record = `jsonb_populate_record(null::${target}, ${value(JSON.stringify(body))}::jsonb)`;
    const changes = Object.keys(body).map((key) => `${name(key)} = (select ${name(key)} from ${record})`);
    sql = `update ${target} set ${changes.join(', ')} ${where} returning ${columns}`;
  } else if (req.method === 'DELETE') {
    sql = `delete from ${target} ${where} returning ${columns}`;
  } else {
    const order = query.get('order')?.split(',').map((o) => `${name(o.split('.')[0]!)} ${o.includes('.desc') ? 'desc' : 'asc'}`);
    const limit = Math.min(Number(query.get('limit') ?? 1000), 1000);
    sql = `select ${columns} from ${target} ${where} ${order ? `order by ${order.join(', ')}` : ''} limit ${limit} offset ${Number(query.get('offset') ?? 0)}`;
  }

  try {
    const { rows, total } = await db.transaction(async (tx) => {
      await tx.exec('set local role service_role');
      const total = prefer.includes('count=exact')
        ? (await tx.query<{ n: number }>(`select count(*)::int n from ${target} ${where}`, values)).rows[0]!.n
        : undefined;
      const result = await tx.query<{ rows: unknown[] }>(`with answer as (${sql}) select coalesce(json_agg(answer), '[]') as rows from answer`, values);
      return { rows: result.rows[0]!.rows, total };
    });
    const headers = { 'content-range': `*/${total ?? '*'}` };
    if (req.method === 'HEAD') return new Response(null, { headers });
    if (req.method !== 'GET' && !prefer.includes('return=representation')) return new Response(null, { status: 204, headers });
    if (!req.headers.get('accept')?.includes('pgrst.object')) return Response.json(rows, { headers });
    if (rows.length === 1) return Response.json(rows[0], { headers });
    const details = `The result contains ${rows.length} rows`;
    return Response.json({ code: 'PGRST116', details, hint: null, message: 'Cannot coerce the result to a single JSON object' }, { status: 406 });
  } catch (error) {
    return Response.json({ message: (error as Error).message, code: (error as { code?: string }).code }, { status: 400 });
  }
}
