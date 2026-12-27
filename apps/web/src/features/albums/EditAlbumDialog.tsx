import type { Album } from '@gallery/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { toast } from '@/components/toast';
import { Button, Dialog, ErrorText } from '@/components/ui';
import { api } from '@/lib/api';
import { AlbumFields, albumValues } from './AlbumFields';

export function EditAlbumDialog({ album, open, onClose }: { album: Album; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (body: object) => api<Album>(`/albums/${album.id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async (updated) => {
      // Update the open page directly: loading the album again could count as another view.
      queryClient.setQueriesData<Album>({ queryKey: ['album', album.id] }, (old) => old && { ...old, ...updated });
      toast('Album updated');
      onClose();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['albums'] }),
        queryClient.invalidateQueries({ queryKey: ['public-albums'] }),
      ]);
    },
  });

  function close() {
    save.reset();
    onClose();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(albumValues(event.currentTarget));
  }

  return (
    <Dialog open={open} onClose={close} title="Edit album">
      <form onSubmit={submit} className="space-y-3">
        <AlbumFields album={album} />
        <p className="text-xs text-mute">
          Face grouping applies to photos uploaded after you turn it on. Turning it off deletes the stored face data.
        </p>
        <ErrorText error={save.error} />
        <Button className="w-full" disabled={save.isPending}>
          Save
        </Button>
      </form>
    </Dialog>
  );
}
