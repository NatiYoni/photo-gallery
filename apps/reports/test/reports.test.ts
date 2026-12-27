import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN, ALBUM, OWNER, albumsApi, as, fakeDb, photosApi } from '@gallery/server/testing';
import { buildReports } from '../src/app';
import { describeFilters, toPdf, toXlsx } from '../src/export';
import { handleUsage } from '../src/usage';

describe('report numbers', () => {
  it('puts together what the three services know', async () => {
    const { db } = fakeDb(({ path, query }) => (path === '/usage_events' ? { total: query.get('kind') === 'eq.view' ? 7 : 3 } : undefined));
    const res = await buildReports({ db, albums: albumsApi(), photos: photosApi() }).inject({ url: '/reports', headers: as(OWNER) });
    expect(res.json()).toEqual([{ albumId: ALBUM, title: 'Trip', category: 'friends', photos: 1, views: 7, downloads: 3, storageBytes: 5 }]);
  });
  it('asks only for the albums of the user, and for all of them as an admin', async () => {
    const list = vi.fn(async () => []);
    const app = buildReports({ db: fakeDb().db, albums: { list }, photos: photosApi() });
    await app.inject({ url: '/reports?category=wedding', headers: as(OWNER) });
    await app.inject({ url: '/reports', headers: as(ADMIN) });
    expect(list.mock.calls).toEqual([[{ owner: OWNER, category: 'wedding' }], [{ owner: undefined, category: undefined }]]);
  });
  it('fails instead of showing 0 when counting fails', async () => {
    const { db } = fakeDb(({ path }) => (path === '/usage_events' ? { status: 500, body: { message: 'down' } } : undefined));
    const res = await buildReports({ db, albums: albumsApi(), photos: photosApi() }).inject({ url: '/reports', headers: as(OWNER) });
    expect(res.statusCode).toBe(500);
  });
});

describe('report export', () => {
  const rows = [{ albumId: 'a', title: '=1+1', category: 'friends' as const, photos: 1, views: 2, downloads: 3, storageBytes: 4 }];
  it('produces PDF and XLSX files', async () => {
    expect((await toPdf(rows)).subarray(0, 4).toString()).toBe('%PDF');
    expect((await toXlsx(rows)).subarray(0, 2).toString()).toBe('PK');
  });
  it('shows the chosen dates and category, every album and the totals in Excel', async () => {
    const book = new ExcelJS.Workbook();
    const two = [...rows, { ...rows[0]!, title: 'Trip', photos: 10, views: 20, downloads: 30, storageBytes: 3 * 1_048_576 }];
    const file = await toXlsx(two, { from: '2026-01-01', to: '2026-01-31', category: 'friends' });
    await book.xlsx.load(file as unknown as ArrayBuffer);
    const lines: unknown[][] = [];
    book.worksheets[0]!.eachRow({ includeEmpty: true }, (row) => void lines.push((row.values as unknown[]).slice(1)));
    expect(lines).toEqual([
      ['Dates (views and downloads)', '2026-01-01 to 2026-01-31'],
      ['Category', 'friends'],
      [],
      ['Album', 'Category', 'Photos', 'Views', 'Downloads', 'Storage (MB)'],
      ["'=1+1", 'friends', 1, 2, 3, 0],
      ['Trip', 'friends', 10, 20, 30, 3],
      ['Total', undefined, 11, 22, 33, 3],
    ]);
  });
  it('says what is covered when only some filters are set, and works without albums', async () => {
    expect(describeFilters({})).toEqual({ dates: 'all', category: 'all' });
    expect(describeFilters({ from: '2026-01-01' }).dates).toBe('from 2026-01-01');
    expect(describeFilters({ to: '2026-01-31' }).dates).toBe('until 2026-01-31');
    expect((await toPdf([])).subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('usage events', () => {
  const at = '2026-01-05T10:00:00.000Z';
  it('are stored with the time when they happened, not when they arrived', async () => {
    const { db, made } = fakeDb();
    await handleUsage({ db }, { type: 'album.viewed', albumId: ALBUM, at });
    await handleUsage({ db }, { type: 'photo.downloaded', albumId: ALBUM, at });
    expect(made('/usage_events').map((c) => JSON.parse(c.body) as object)).toEqual([
      { album_id: ALBUM, kind: 'view', created_at: at },
      { album_id: ALBUM, kind: 'download', created_at: at },
    ]);
  });
  it('are deleted with the album', async () => {
    const { db, made } = fakeDb();
    await handleUsage({ db }, { type: 'album.deleted', albumId: ALBUM, at });
    expect(made('/usage_events', 'DELETE')[0]?.query.get('album_id')).toBe(`eq.${ALBUM}`);
  });
  it('throw when they are not saved, so the queue keeps them', async () => {
    const { db } = fakeDb(() => ({ status: 500, body: { message: 'down' } }));
    await expect(handleUsage({ db }, { type: 'album.viewed', albumId: ALBUM, at })).rejects.toThrow('down');
  });
});
