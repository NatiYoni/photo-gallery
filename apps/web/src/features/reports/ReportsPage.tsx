import type { PhotoNumbers, ReportRow } from '@gallery/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MessageCircle, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, ErrorText, Input, Select, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { CategoryOptions } from '../albums/AlbumFields';

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

/** Likes, dislikes and comments of every photo, loaded when the list is opened. */
function PhotoList({ albumId }: { albumId: string }) {
  const [open, setOpen] = useState(false);
  const photos = useQuery({
    queryKey: ['report-photos', albumId],
    queryFn: () => api<PhotoNumbers[]>(`/reports/albums/${albumId}/photos`),
    enabled: open,
  });
  return (
    <details className="mt-3 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-accent">Numbers per photo</summary>
      <ErrorText error={photos.error} />
      {photos.isLoading && <Skeleton className="mt-3 h-20" />}
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {photos.data?.map((p) => (
          <li key={p.photoId} className="overflow-hidden rounded-xl bg-white">
            {p.thumbUrl ? (
              <img src={p.thumbUrl} alt={`Photo from ${new Date(p.created_at).toLocaleDateString()}`} loading="lazy" className="aspect-square w-full object-cover" />
            ) : (
              <span className="flex aspect-square items-center justify-center text-xs text-mute">No preview</span>
            )}
            <p className="flex justify-around p-2 text-xs">
              {([['likes', ThumbsUp], ['dislikes', ThumbsDown], ['comments', MessageCircle]] as const).map(([key, Icon]) => (
                <span key={key} role="img" aria-label={`${p[key]} ${key}`} className="flex items-center gap-1">
                  <Icon size={12} aria-hidden /> {p[key]}
                </span>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ReportsPage() {
  const [filters, setFilters] = useState({ from: '', to: '', category: '' });
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== '')).toString();
  const report = useQuery({ queryKey: ['report', query], queryFn: () => api<ReportRow[]>(`/reports?${query}`) });
  const save = useMutation({
    mutationFn: async (format: 'pdf' | 'xlsx') => {
      const blob = await api<Blob>(`/reports/export?format=${format}&${query}`);
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href: url, download: `gallery-report.${format}` }).click();
      URL.revokeObjectURL(url);
    },
  });
  const rows = report.data ?? [];
  const max = Math.max(1, ...rows.map((r) => r.views));
  const totals = [
    ['Views', rows.reduce((s, r) => s + r.views, 0)],
    ['Downloads', rows.reduce((s, r) => s + r.downloads, 0)],
    ['Likes', rows.reduce((s, r) => s + r.likes, 0)],
    ['Dislikes', rows.reduce((s, r) => s + r.dislikes, 0)],
    ['Comments', rows.reduce((s, r) => s + r.comments, 0)],
    ['Storage', mb(rows.reduce((s, r) => s + r.storageBytes, 0))],
  ] as const;

  return (
    <>
      <h1 className="mb-6 text-4xl font-semibold">Reports</h1>
      <div className="mb-6 grid gap-2 sm:grid-cols-5">
        <Input type="date" aria-label="From date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        <Input type="date" aria-label="To date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        <Select aria-label="Category" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
          <option value="">All categories</option>
          <CategoryOptions />
        </Select>
        <Button variant="secondary" onClick={() => save.mutate('pdf')}>
          Export PDF
        </Button>
        <Button variant="secondary" onClick={() => save.mutate('xlsx')}>
          Export Excel
        </Button>
      </div>
      <p className="mb-4 text-xs text-mute">Dates filter views and downloads. Likes, dislikes, comments and storage are current totals.</p>
      <ErrorText error={report.error ?? save.error} />
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
        {totals.map(([label, value]) => (
          <Card key={label}>
            <p className="text-sm text-mute">{label}</p>
            <p className="text-3xl font-semibold">{value}</p>
          </Card>
        ))}
      </div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.albumId} className="rounded-2xl bg-mist p-4">
            <div className="flex flex-wrap justify-between gap-x-4 text-sm">
              <strong>{r.title}</strong>
              <span className="text-mute">
                {r.photos} photos · {r.views} views · {r.downloads} downloads · {r.likes} likes · {r.dislikes} dislikes · {r.comments} comments · {mb(r.storageBytes)}
              </span>
            </div>
            <div className="mt-2 h-2 rounded-full bg-white">
              <div className="h-2 rounded-full bg-accent transition-all" style={{ width: `${(r.views / max) * 100}%` }} />
            </div>
            {r.photos > 0 && <PhotoList albumId={r.albumId} />}
          </li>
        ))}
      </ul>
    </>
  );
}
