import type { Photo } from '@gallery/shared';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { ErrorText, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '../auth/auth';
import { AlbumPage } from './AlbumPage';
import { PhotoView } from './Lightbox';

/** What a share link opens: a whole album or one photo. */
export function SharedPage() {
  const token = useParams().token ?? '';
  const signedIn = useAuth((s) => s.session !== null);
  const link = useQuery({
    queryKey: ['shared', token],
    queryFn: () => api<{ albumId: string; photoId: string | null }>(`/shared/${encodeURIComponent(token)}`),
    retry: false,
  });
  if (link.error) return <ErrorText error={link.error} />;
  if (!link.data) return <p>Loading…</p>;
  const { albumId, photoId } = link.data;
  return (
    <>
      {signedIn && <p className="mb-6 text-xs text-mute">You are signed in, so the owner can see that you opened this link.</p>}
      {photoId ? <SharedPhoto photoId={photoId} shareToken={token} /> : <AlbumPage albumId={albumId} shareToken={token} />}
    </>
  );
}

function SharedPhoto({ photoId, shareToken }: { photoId: string; shareToken: string }) {
  const photo = useQuery({
    queryKey: ['photo', photoId, shareToken],
    queryFn: () => api<Photo>(`/photos/${photoId}`, { shareToken }),
    refetchInterval: (q) => (q.state.data?.status === 'processing' ? 3000 : false),
  });
  if (photo.error) return <ErrorText error={photo.error} />;
  if (!photo.data) return <Skeleton className="h-96" />;
  if (!photo.data.previewUrl) return <p className="text-mute">This photo is not ready yet.</p>;
  return (
    <div className="mx-auto max-w-3xl">
      <PhotoView photo={photo.data} shareToken={shareToken} />
    </div>
  );
}
