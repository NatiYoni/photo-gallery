import type { Album } from '@gallery/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Images, Lock, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from '@/components/toast';
import { Button, Dialog, EmptyState, ErrorText, Input, Select, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { AlbumFields, albumValues, CategoryOptions } from './AlbumFields';

const byName = (a: Album, b: Album) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
const byDate = (a: Album, b: Album) => Date.parse(a.created_at) - Date.parse(b.created_at);
const SORTS = {
  newest: { label: 'Newest first', compare: (a: Album, b: Album) => byDate(b, a) },
  oldest: { label: 'Oldest first', compare: byDate },
  name: { label: 'Name A to Z', compare: byName },
  nameDown: { label: 'Name Z to A', compare: (a: Album, b: Album) => byName(b, a) },
};
type Sort = keyof typeof SORTS;

function AlbumGrid({ albums }: { albums: Album[] }) {
  return (
    <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {albums.map((album, i) => (
        <motion.li
          key={album.id}
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: Math.min(i * 0.05, 0.4) }}
          whileHover={{ y: -6 }}
        >
          <Link to={`/albums/${album.id}`} className="group block">
            <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-3xl bg-gradient-to-br from-sky-100 via-violet-100 to-rose-100">
              {album.coverUrl ? (
                <img src={album.coverUrl} alt="" loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-105" />
              ) : (
                <Images className="text-mute" />
              )}
              {album.visibility === 'private' && (
                <span className="absolute right-3 top-3 rounded-full bg-white/80 p-2 backdrop-blur">
                  <Lock size={14} aria-label="Private" />
                </span>
              )}
            </div>
            <h3 className="mt-3 text-lg font-semibold">{album.title}</h3>
            <p className="text-sm capitalize text-mute">{album.category}</p>
          </Link>
        </motion.li>
      ))}
    </ul>
  );
}

function AlbumBrowser({ albums, loading, empty }: { albums: Album[]; loading: boolean; empty: ReactNode }) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  if (loading) {
    return (
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((n) => (
          <Skeleton key={n} className="aspect-[4/3]" />
        ))}
      </div>
    );
  }
  if (albums.length === 0) return empty;
  const shown = albums
    .filter((a) => a.title.toLowerCase().includes(search.trim().toLowerCase()) && (!category || a.category === category))
    .sort(SORTS[sort].compare);
  return (
    <>
      <div className="mb-8 flex flex-col gap-2 sm:flex-row">
        <Input type="search" placeholder="Search albums" aria-label="Search albums" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Filter by category" className="capitalize sm:w-56" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          <CategoryOptions />
        </Select>
        <Select aria-label="Sort albums" className="sm:w-48" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          {Object.entries(SORTS).map(([key, { label }]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      {shown.length === 0 ? <EmptyState title="No matches" hint="Try a different search or category." /> : <AlbumGrid albums={shown} />}
    </>
  );
}

export function ExplorePage() {
  const albums = useQuery({ queryKey: ['public-albums'], queryFn: () => api<Album[]>('/public/albums') });
  return (
    <>
      <h1 className="mb-8 text-4xl font-semibold">Explore</h1>
      <ErrorText error={albums.error} />
      <AlbumBrowser
        albums={albums.data ?? []}
        loading={albums.isPending}
        empty={<EmptyState title="Nothing public yet" hint="Public albums will appear here." />}
      />
    </>
  );
}

export function AlbumsPage() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const albums = useQuery({ queryKey: ['albums'], queryFn: () => api<Album[]>('/albums') });
  const create = useMutation({
    mutationFn: (body: object) => api<Album>('/albums', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setOpen(false);
      toast('Album created');
      await queryClient.invalidateQueries({ queryKey: ['albums'] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create.mutate(albumValues(event.currentTarget));
  }

  return (
    <>
      <div className="mb-8 flex items-center justify-between">
        <h1 className="text-4xl font-semibold">My albums</h1>
        <Button onClick={() => setOpen(true)}>
          <Plus size={16} /> New album
        </Button>
      </div>
      <ErrorText error={albums.error} />
      <AlbumBrowser
        albums={albums.data ?? []}
        loading={albums.isPending}
        empty={
          <EmptyState title="Create your first album" hint="Collect a wedding, an exhibition or a weekend with friends.">
            <Button onClick={() => setOpen(true)}>New album</Button>
          </EmptyState>
        }
      />

      <Dialog open={open} onClose={() => setOpen(false)} title="New album">
        <form onSubmit={submit} className="space-y-3">
          <AlbumFields />
          <ErrorText error={create.error} />
          <Button className="w-full" disabled={create.isPending}>
            Create
          </Button>
        </form>
      </Dialog>
    </>
  );
}
