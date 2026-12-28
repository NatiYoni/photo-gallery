import type { Album, FaceGroup, Photo } from '@gallery/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, RotateCw, Share2, Trash2, Upload, Users } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { toast } from '@/components/toast';
import { Button, EmptyState, ErrorText, Skeleton, cn } from '@/components/ui';
import { api } from '@/lib/api';
import { EditAlbumDialog } from '../albums/EditAlbumDialog';
import { ShareDialog } from '../albums/ShareDialog';
import { Lightbox } from './Lightbox';

export function AlbumPage({ albumId: fixedId, shareToken }: { albumId?: string; shareToken?: string }) {
  const params = useParams();
  const albumId = fixedId ?? params.id ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState('');
  const [sharing, setSharing] = useState(false);
  const [groupId, setGroupId] = useState<number | null>(null);

  const album = useQuery({
    queryKey: ['album', albumId, shareToken],
    queryFn: () => api<Album & { canManage: boolean }>(`/albums/${albumId}`, { shareToken }),
    staleTime: Infinity, // one visit = one recorded view
  });
  const photos = useQuery({
    queryKey: ['photos', albumId, shareToken],
    queryFn: () => api<Photo[]>(`/albums/${albumId}/photos`, { shareToken }),
    refetchInterval: (q) => (q.state.data?.some((p) => p.status === 'processing') ? 3000 : false),
  });
  const canManage = album.data?.canManage ?? false;
  const faces = useQuery({
    queryKey: ['faces', albumId, photos.dataUpdatedAt],
    queryFn: () => api<FaceGroup[]>(`/albums/${albumId}/face-groups`),
    enabled: canManage && album.data?.face_grouping === true,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['photos', albumId] });

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const allowed = files.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type) && f.size <= 15 * 1024 * 1024);
      if (allowed.length < files.length) toast('Skipped files: only JPEG, PNG or WebP up to 15 MB', 'error');
      for (const [i, file] of allowed.entries()) {
        setProgress(`${i + 1} of ${allowed.length}`);
        const form = new FormData();
        form.append('file', file);
        await api(`/albums/${albumId}/photos`, { method: 'POST', body: form });
      }
      return allowed.length;
    },
    onSuccess: (count) => void (count > 0 && toast(`${count} photo${count === 1 ? '' : 's'} uploaded`)),
    onSettled: () => {
      setProgress('');
      return refresh();
    },
  });
  const retry = useMutation({
    mutationFn: (photoId: string) => api(`/photos/${photoId}/retry`, { method: 'POST' }),
    onSettled: refresh,
  });
  const removeAlbum = useMutation({
    mutationFn: () => api(`/albums/${albumId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['albums'] });
      await navigate('/albums');
    },
  });

  if (album.error) return <ErrorText error={album.error} />;
  if (!album.data) {
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[1, 2, 3, 4].map((n) => (
          <Skeleton key={n} className="aspect-square" />
        ))}
      </div>
    );
  }

  // Ignore groups cached from before face grouping was turned off.
  const faceGroups = album.data.face_grouping ? (faces.data ?? []) : [];
  const group = faceGroups.find((g) => g.id === groupId);
  const visible = (photos.data ?? []).filter((p) => !group || group.photoIds.includes(p.id));

  const openable = visible.filter((p) => p.previewUrl);
  const index = openable.findIndex((p) => p.id === activeId);
  const active = openable[index];
  const step = (by: number) => setActiveId(openable[(index + by + openable.length) % openable.length]?.id ?? null);

  return (
    <div
      className={cn('min-h-[50vh] rounded-3xl', dragging && 'outline-2 outline-dashed outline-offset-8 outline-accent')}
      onDragOver={(e) => {
        if (!canManage) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        if (!canManage) return;
        e.preventDefault();
        setDragging(false);
        if (!upload.isPending) upload.mutate(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium capitalize text-accent">{album.data.category}</p>
          <h1 className="text-4xl font-semibold sm:text-5xl">{album.data.title}</h1>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <label>
                <Upload size={16} /> {upload.isPending ? `Uploading ${progress}` : 'Upload'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="sr-only"
                  disabled={upload.isPending}
                  onChange={(e) => {
                    upload.mutate(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
              </label>
            </Button>
            <Button variant="secondary" onClick={() => setSharing(true)}>
              <Share2 size={16} /> Share
            </Button>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil size={16} /> Edit
            </Button>
            <Button
              variant="secondary"
              aria-label="Delete album"
              onClick={() => window.confirm('Delete this album and all its photos?') && removeAlbum.mutate()}
            >
              <Trash2 size={16} />
            </Button>
          </div>
        )}
      </header>

      <ErrorText error={upload.error ?? photos.error ?? retry.error ?? removeAlbum.error} />
      {faceGroups.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <Users size={16} />
          <Button size="sm" variant={group ? 'secondary' : 'primary'} onClick={() => setGroupId(null)}>
            All
          </Button>
          {faceGroups.map((g) => (
            <Button key={g.id} size="sm" variant={g.id === groupId ? 'primary' : 'secondary'} onClick={() => setGroupId(g.id)}>
              Person {g.id} ({g.photoIds.length})
            </Button>
          ))}
        </div>
      )}

      {photos.data?.length === 0 && (
        <EmptyState title="No photos yet" hint={canManage ? 'Drag photos here or use the Upload button.' : 'Check back soon.'} />
      )}
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {visible.map((photo) => (
          <motion.li layout key={photo.id} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}>
            <button
              className={cn('block aspect-square w-full overflow-hidden rounded-2xl bg-mist', photo.thumbUrl && 'cursor-zoom-in')}
              disabled={!photo.thumbUrl}
              onClick={() => setActiveId(photo.id)}
              aria-label="Open photo"
            >
              {photo.thumbUrl ? (
                <motion.img layoutId={photo.id} whileHover={{ scale: 1.05 }} src={photo.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
              ) : (
                <span className={cn('text-sm text-mute', photo.status === 'processing' && 'animate-pulse')}>
                  {photo.status === 'failed' ? 'Failed' : 'Processing…'}
                </span>
              )}
            </button>
            {canManage && photo.status === 'failed' && (
              <Button
                size="sm"
                variant="secondary"
                className="mt-2 w-full"
                disabled={retry.isPending}
                onClick={() => retry.mutate(photo.id)}
              >
                <RotateCw size={14} /> Try again
              </Button>
            )}
          </motion.li>
        ))}
      </ul>

      {active && (
        <Lightbox
          key={active.id}
          photo={active}
          managed={canManage ? album.data : undefined}
          shareToken={shareToken}
          onStep={openable.length > 1 ? step : undefined}
          onClose={() => setActiveId(null)}
          onDeleted={() => {
            setActiveId(null);
            toast('Photo deleted');
            void refresh();
          }}
        />
      )}
      {canManage && <ShareDialog album={album.data} open={sharing} onClose={() => setSharing(false)} />}
      {canManage && <EditAlbumDialog album={album.data} open={editing} onClose={() => setEditing(false)} />}
    </div>
  );
}
