import type { AdminAlbum, AdminUser, Role } from '@gallery/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from '@/components/toast';
import { Button, Card, Dialog, EmptyState, ErrorText, Input, Select, Skeleton, cn } from '@/components/ui';
import { api } from '@/lib/api';
import { useMe } from './useMe';

const matches = (search: string, ...values: (string | null)[]) =>
  values.some((v) => v?.toLowerCase().includes(search.trim().toLowerCase()));

export function AdminPage() {
  const me = useMe();
  const [tab, setTab] = useState<'users' | 'albums'>('users');
  const [search, setSearch] = useState('');
  const isAdmin = me.data?.role === 'admin';
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api<AdminUser[]>('/admin/users'), enabled: isAdmin });
  const albums = useQuery({ queryKey: ['admin', 'albums'], queryFn: () => api<AdminAlbum[]>('/admin/albums'), enabled: isAdmin });

  if (me.isPending) return <Skeleton className="h-64" />;
  if (me.error) return <ErrorText error={me.error} />;
  if (!isAdmin) return <EmptyState title="Admins only" hint="Your account does not have access to this page." />;

  const totals = [
    ['Users', users.data?.length],
    ['Albums', albums.data?.length],
    ['Public albums', albums.data?.filter((a) => a.visibility === 'public').length],
  ] as const;

  return (
    <>
      <h1 className="mb-6 text-4xl font-semibold">Admin</h1>
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        {totals.map(([label, value]) => (
          <Card key={label}>
            <p className="text-sm text-mute">{label}</p>
            <p className="text-3xl font-semibold">{value ?? '…'}</p>
          </Card>
        ))}
      </div>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex gap-2">
          {(['users', 'albums'] as const).map((name) => (
            <Button key={name} variant={tab === name ? 'primary' : 'secondary'} aria-pressed={tab === name} className="capitalize" onClick={() => setTab(name)}>
              {name}
            </Button>
          ))}
        </div>
        <Input type="search" placeholder={`Search ${tab}`} aria-label={`Search ${tab}`} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {tab === 'users' ? (
        <List error={users.error} loading={users.isPending}>
          {users.data
            ?.filter((u) => matches(search, u.name, u.email))
            .map((u) => <UserRow key={u.id} user={u} isMe={u.id === me.data.id} />)}
        </List>
      ) : (
        <List error={albums.error} loading={albums.isPending}>
          {albums.data
            ?.filter((a) => matches(search, a.title, a.ownerName, a.category))
            .map((a) => <AlbumRow key={a.id} album={a} />)}
        </List>
      )}
    </>
  );
}

function List({ error, loading, children }: { error: Error | null; loading: boolean; children: ReactNode[] | undefined }) {
  if (error) return <ErrorText error={error} />;
  if (loading) return <Skeleton className="h-64" />;
  if (!children?.length) return <EmptyState title="No matches" hint="Try a different search." />;
  return <ul className="space-y-3">{children}</ul>;
}

const row = 'flex flex-col gap-3 rounded-2xl bg-mist p-4 text-sm sm:flex-row sm:items-center sm:justify-between';

function UserRow({ user, isMe }: { user: AdminUser; isMe: boolean }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (role: Role) => api(`/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ role }) }),
    onSuccess: async () => {
      toast('Role changed');
      await queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (error) => toast(error.message, 'error'),
  });
  return (
    <li className={row}>
      <div className="min-w-0">
        <strong>{user.name}</strong> {isMe && <span className="text-mute">(you)</span>}
        <p className="truncate text-mute">
          {user.email ?? 'No e-mail'} · {user.albums} {user.albums === 1 ? 'album' : 'albums'}
        </p>
      </div>
      <Select
        aria-label={`Role of ${user.name}`}
        className="sm:w-32"
        value={user.role}
        disabled={isMe || change.isPending}
        title={isMe ? 'You cannot change your own role' : undefined}
        onChange={(e) => change.mutate(e.target.value as Role)}
      >
        <option value="owner">Owner</option>
        <option value="admin">Admin</option>
      </Select>
    </li>
  );
}

function AlbumRow({ album }: { album: AdminAlbum }) {
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState(false);
  const done = async (message: string) => {
    toast(message);
    setDeleting(false);
    // Other pages show albums too, so refresh everything that is on screen.
    await queryClient.invalidateQueries();
  };
  const visibility = album.visibility === 'public' ? 'private' : 'public';
  const change = useMutation({
    mutationFn: () => api(`/albums/${album.id}`, { method: 'PATCH', body: JSON.stringify({ visibility }) }),
    onSuccess: () => done(`Album is now ${visibility}`),
    onError: (error) => toast(error.message, 'error'),
  });
  const remove = useMutation({
    mutationFn: () => api(`/albums/${album.id}`, { method: 'DELETE' }),
    onSuccess: () => done('Album deleted'),
  });
  return (
    <li className={row}>
      <div className="min-w-0">
        <Link to={`/albums/${album.id}`} className="font-bold hover:underline">
          {album.title}
        </Link>
        <p className="truncate text-mute">
          {album.ownerName} · <span className="capitalize">{album.category}</span> · {new Date(album.created_at).toLocaleDateString()}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <span className={cn('rounded-full px-3 py-1 text-xs', album.visibility === 'public' ? 'bg-sky-100 text-sky-900' : 'bg-white text-mute')}>
          {album.visibility === 'public' ? 'Public' : 'Private'}
        </span>
        <Button size="sm" variant="ghost" disabled={change.isPending} onClick={() => change.mutate()}>
          Make {visibility}
        </Button>
        <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </div>
      <Dialog open={deleting} onClose={() => setDeleting(false)} title="Delete this album?">
        <p className="mb-4 text-sm text-mute">
          “{album.title}” by {album.ownerName} and all its photos will be deleted. This cannot be undone.
        </p>
        <ErrorText error={remove.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleting(false)}>
            Cancel
          </Button>
          <Button className="bg-red-600" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Delete album
          </Button>
        </div>
      </Dialog>
    </li>
  );
}
