import { describe, expect, it } from 'vitest';
import { ADMIN, OWNER, albumsApi, as, fakeDb, photosApi } from '@gallery/server/testing';
import { buildReports } from '../src/app';

const setRole = (id: string, by: string, role = 'admin') => ({
  method: 'PATCH' as const,
  url: `/admin/users/${id}`,
  headers: as(by),
  payload: { role },
});

describe('admin', () => {
  it('refuses everyone who is not an admin, and changes nothing', async () => {
    const { db, made } = fakeDb();
    const app = buildReports({ db, albums: albumsApi(), photos: photosApi() });
    for (const url of ['/admin/users', '/admin/albums']) {
      expect((await app.inject({ url })).statusCode).toBe(401);
      expect((await app.inject({ url, headers: as(OWNER) })).statusCode).toBe(403);
    }
    expect((await app.inject(setRole(OWNER, OWNER))).statusCode).toBe(403);
    for (const id of [OWNER, ADMIN]) expect(made(`/admin/users/${id}`, 'PUT')).toHaveLength(0);
  });

  it('changes the role of one user', async () => {
    const { db, made } = fakeDb();
    expect((await buildReports({ db, albums: albumsApi(), photos: photosApi() }).inject(setRole(OWNER, ADMIN))).statusCode).toBe(200);
    expect(made(`/admin/users/${OWNER}`, 'PUT')).toMatchObject([{ body: '{"app_metadata":{"role":"admin"}}' }]);
  });

  it('does not let admins lock themselves out, and refuses unknown roles', async () => {
    const { db, made } = fakeDb();
    const app = buildReports({ db, albums: albumsApi(), photos: photosApi() });
    expect((await app.inject(setRole(ADMIN, ADMIN, 'owner'))).statusCode).toBe(409);
    expect((await app.inject(setRole(OWNER, ADMIN, 'king'))).statusCode).toBe(400);
    for (const id of [OWNER, ADMIN]) expect(made(`/admin/users/${id}`, 'PUT')).toHaveLength(0);
  });

  it('lists users with their e-mail and number of albums, and albums with the name of their owner', async () => {
    const users = [{ id: OWNER, email: 'a@example.com', app_metadata: {}, user_metadata: { name: 'Abebe' } }];
    const { db } = fakeDb(({ path }) => (path === '/admin/users' ? { body: { users } } : undefined));
    const app = buildReports({ db, albums: albumsApi(), photos: photosApi() });
    const list = async (what: string) => (await app.inject({ url: `/admin/${what}`, headers: as(ADMIN) })).json<object[]>();
    expect(await list('users')).toEqual([{ id: OWNER, name: 'Abebe', email: 'a@example.com', role: 'owner', albums: 1 }]);
    expect(await list('albums')).toMatchObject([{ title: 'Trip', ownerName: 'Abebe' }]);
  });
});
