import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { ReportRow } from '@gallery/shared';

export interface ReportFilters {
  from?: string | undefined;
  to?: string | undefined;
  category?: string | undefined;
}

const mb = (bytes: number) => (bytes / 1_048_576).toFixed(2);

export function describeFilters({ from, to, category }: ReportFilters) {
  const dates = from && to ? `${from} to ${to}` : from ? `from ${from}` : to ? `until ${to}` : 'all';
  return { dates, category: category ?? 'all' };
}

export function totalsOf(rows: ReportRow[]) {
  const sum = (key: keyof Omit<ReportRow, 'albumId' | 'title' | 'category'>) => rows.reduce((total, r) => total + r[key], 0);
  return {
    photos: sum('photos'),
    views: sum('views'),
    downloads: sum('downloads'),
    likes: sum('likes'),
    dislikes: sum('dislikes'),
    comments: sum('comments'),
    storageBytes: sum('storageBytes'),
  };
}

export async function toXlsx(rows: ReportRow[], filters: ReportFilters = {}): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Gallery report');
  sheet.columns = [
    { header: 'Album', key: 'title', width: 32 },
    { header: 'Category', key: 'category', width: 16 },
    { header: 'Photos', key: 'photos', width: 10 },
    { header: 'Views', key: 'views', width: 10 },
    { header: 'Downloads', key: 'downloads', width: 12 },
    { header: 'Likes', key: 'likes', width: 10 },
    { header: 'Dislikes', key: 'dislikes', width: 10 },
    { header: 'Comments', key: 'comments', width: 12 },
    { header: 'Storage (MB)', key: 'storage', width: 14 },
  ];
  // Prefix formula-like titles so spreadsheet apps treat them as text.
  for (const r of rows) {
    sheet.addRow({ ...r, title: /^[=+\-@]/.test(r.title) ? `'${r.title}` : r.title, storage: Number(mb(r.storageBytes)) });
  }
  const totals = totalsOf(rows);
  sheet.addRow({ title: 'Total', ...totals, storage: Number(mb(totals.storageBytes)) }).font = { bold: true };
  sheet.getRow(1).font = { bold: true };
  // Inserted last, because sheet.columns writes the table header to row 1.
  const about = describeFilters(filters);
  sheet.insertRows(1, [['Dates (views and downloads)', about.dates], ['Category', about.category], []]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

export function toPdf(rows: ReportRow[], filters: ReportFilters = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const numbers = (r: Omit<ReportRow, 'albumId' | 'title' | 'category'>) =>
      `Photos ${r.photos} · Views ${r.views} · Downloads ${r.downloads} · Likes ${r.likes} · Dislikes ${r.dislikes} · Comments ${r.comments} · Storage ${mb(r.storageBytes)} MB`;
    const about = describeFilters(filters);
    doc.fontSize(22).text('Gallery report');
    doc.fontSize(10).text(`Dates (views and downloads): ${about.dates}`).text(`Category: ${about.category}`).moveDown();
    for (const r of rows) {
      doc.fontSize(13).text(`${r.title} (${r.category})`);
      doc.fontSize(10).text(numbers(r)).moveDown(0.6);
    }
    if (rows.length === 0) doc.fontSize(11).text('No albums match these filters.');
    else {
      doc.moveDown(0.4).fontSize(13).text(`Total (${rows.length} album${rows.length === 1 ? '' : 's'})`);
      doc.fontSize(10).text(numbers(totalsOf(rows)));
    }
    doc.end();
  });
}
