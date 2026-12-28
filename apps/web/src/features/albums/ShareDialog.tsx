import { PRIVATE_LINK_HOURS, type Album, type ShareLink } from '@gallery/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Dialog, ErrorText, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { LinkActions, linkUrl } from './LinkActions';

type NewLink = ShareLink & { qr: string };

const LIFETIMES = [
  { hours: 1, label: 'Expires in 1 hour' },
  { hours: 24, label: 'Expires in 1 day' },
  { hours: 168, label: 'Expires in 7 days' },
  { hours: null, label: 'Never expires' },
];

/** Shares the album, or only one photo of it when photoId is given. */
export function ShareDialog({ album, photoId, open, onClose }: { album: Album; photoId?: string; open: boolean; onClose: () => void }) {
  const albumId = album.id;
  const isPrivate = album.visibility === 'private';
  const lifetimes = LIFETIMES.filter(({ hours }) => !isPrivate || (hours !== null && hours <= PRIVATE_LINK_HOURS));
  const [hours, setHours] = useState('24');
  const queryClient = useQueryClient();
  const links = useQuery({
    queryKey: ['shares', albumId],
    queryFn: () => api<ShareLink[]>(`/albums/${albumId}/shares`),
    enabled: open,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['shares', albumId] });
  const create = useMutation({
    mutationFn: () =>
      api<NewLink>(`/albums/${albumId}/shares`, {
        method: 'POST',
        body: JSON.stringify({ expiresInHours: hours === '' ? null : Number(hours), photoId }),
      }),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/albums/${albumId}/shares/${id}`, { method: 'DELETE' }),
    onSuccess: (_, id) => {
      if (id === create.data?.id) create.reset();
      return refresh();
    },
  });

  // The new link is shown with its QR code, so it is left out of the list below.
  const created = create.data;
  const others = (links.data ?? []).filter((link) => link.id !== created?.id && (!photoId || link.photo_id === photoId));

  const item = (link: ShareLink, whole = false) => (
    <div className="rounded-xl bg-mist p-3 text-sm">
      <p className={whole ? 'break-all' : 'truncate'}>{linkUrl(link.token)}</p>
      <p className="text-xs text-mute">
        {!photoId && link.photo_id && 'One photo · '}
        {link.expires_at ? `Until ${new Date(link.expires_at).toLocaleString()}` : 'No expiry'}
      </p>
      <div className="mt-2 flex flex-wrap gap-2 [&>button]:bg-white">
        <LinkActions url={linkUrl(link.token)} />
        <Button size="sm" variant="ghost" className="ml-auto" disabled={revoke.isPending} onClick={() => revoke.mutate(link.id)}>
          Revoke
        </Button>
      </div>
    </div>
  );

  return (
    <Dialog open={open} onClose={onClose} title={photoId ? 'Share photo' : 'Share album'}>
      <div className="flex gap-2">
        <Select value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Link lifetime">
          {lifetimes.map(({ hours, label }) => (
            <option key={label} value={hours ?? ''}>
              {label}
            </option>
          ))}
        </Select>
        <Button onClick={() => create.mutate()} disabled={create.isPending}>
          Create
        </Button>
      </div>
      {isPrivate && <p className="mt-2 text-xs text-mute">This album is private, so its links last 1 day at most.</p>}
      <ErrorText error={create.error ?? revoke.error ?? links.error} />
      {created && (
        <div className="mt-4">
          <img src={created.qr} alt="QR code for the share link" className="mx-auto w-48" />
          {item(created, true)}
        </div>
      )}
      {others.length > 0 && (
        <>
          <h3 className="mb-2 mt-5 text-sm font-semibold">{created ? 'Other active links' : 'Active links'}</h3>
          <ul className="space-y-2">
            {others.map((link) => (
              <li key={link.id}>{item(link)}</li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
