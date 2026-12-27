// For tests only: a real Postgres in memory, with the parts that Supabase would provide.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';

const folder = new URL('../migrations/', import.meta.url);
const files = readdirSync(folder).sort();

/** Runs the migrations from one number up to another, in order. */
export async function migrate(db: PGlite, from = 1, to = Infinity) {
  for (const file of files) {
    const number = Number(file.slice(0, 3));
    if (number >= from && number <= to) await db.exec(readFileSync(new URL(file, folder), 'utf8'));
  }
}

export async function emptyDatabase() {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (
      id uuid primary key default gen_random_uuid(),
      email text,
      raw_app_meta_data jsonb,
      raw_user_meta_data jsonb
    );
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean);
    create schema extensions;
    grant usage on schema auth, extensions to anon, authenticated, service_role;
  `);
  return db;
}
