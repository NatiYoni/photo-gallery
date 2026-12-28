import type { ShareLink } from '@gallery/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Dialog, ErrorText, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { LinkActions, linkUrl } from './LinkActions';

type NewLink = ShareLink & { url: string; qr: string };

export function ShareDialog({ albumId, open, onClose }: { albumId: string; open: boolean; onClose: () => void }) {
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
        body: JSON.stringify({ expiresInHours: hours === '' ? null : Number(hours) }),
      }),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/albums/${albumId}/shares/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      create.reset();
      return refresh();
    },
  });

  return (
    <Dialog open={open} onClose={onClose} title="Share album">
      <div className="flex gap-2">
        <Select value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Link lifetime">
          <option value="1">Expires in 1 hour</option>
          <option value="24">Expires in 1 day</option>
          <option value="168">Expires in 7 days</option>
          <option value="">Never expires</option>
        </Select>
        <Button onClick={() => create.mutate()} disabled={create.isPending}>
          Create
        </Button>
      </div>
      <ErrorText error={create.error ?? revoke.error ?? links.error} />
      {create.data && (
        <div className="mt-4 text-center">
          <img src={create.data.qr} alt="QR code for the share link" className="mx-auto w-48" />
          <p className="mb-3 break-all rounded-xl border border-neutral-300 p-3 text-left text-sm">{create.data.url}</p>
          <div className="flex justify-center gap-2">
            <LinkActions url={create.data.url} />
          </div>
        </div>
      )}
      <ul className="mt-4 space-y-2">
        {links.data?.map((link) => (
          <li key={link.id} className="rounded-xl bg-mist p-3 text-sm">
            <p className="truncate">{linkUrl(link.token)}</p>
            <p className="text-xs text-mute">
              {link.expires_at ? `Until ${new Date(link.expires_at).toLocaleString()}` : 'No expiry'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2 [&>button]:bg-white">
              <LinkActions url={linkUrl(link.token)} />
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => revoke.mutate(link.id)}>
                Revoke
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
