import type { Comment, Photo } from '@gallery/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Button, Dialog, ErrorText, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '../auth/auth';

function CommentItem({ comment, shareToken }: { comment: Comment; shareToken?: string | undefined }) {
  const [editing, setEditing] = useState(false);
  const queryClient = useQueryClient();
  const url = `/photos/${comment.photo_id}/comments/${comment.id}`;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['comments', comment.photo_id] });
  const save = useMutation({
    mutationFn: (body: string) => api(url, { method: 'PATCH', body: JSON.stringify({ body }), shareToken }),
    onSuccess: async () => {
      await refresh();
      setEditing(false);
    },
  });
  const remove = useMutation({ mutationFn: () => api(url, { method: 'DELETE' }), onSuccess: refresh });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(String(new FormData(event.currentTarget).get('body')));
  }

  return (
    <li className="rounded-xl bg-mist p-3 text-sm">
      {editing ? (
        <form onSubmit={submit} className="flex flex-wrap gap-2">
          <Input name="body" aria-label="Edit comment" defaultValue={comment.body} required maxLength={500} autoFocus className="min-w-40 flex-1" />
          <Button disabled={save.isPending}>Save</Button>
          <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 break-words">
            <strong>{comment.author_name}</strong> {comment.body}
          </p>
          {comment.mine && (
            <span className="flex shrink-0 gap-3">
              <button className="cursor-pointer text-accent" onClick={() => setEditing(true)}>
                Edit
              </button>
              <button
                className="cursor-pointer text-accent disabled:opacity-40"
                disabled={remove.isPending}
                onClick={() => window.confirm('Delete this comment?') && remove.mutate()}
              >
                Delete
              </button>
            </span>
          )}
        </div>
      )}
      <ErrorText error={save.error ?? remove.error} />
    </li>
  );
}

export function Lightbox(props: {
  photo: Photo;
  canManage: boolean;
  shareToken?: string | undefined;
  onClose: () => void;
  onDeleted: () => void;
  onStep?: ((by: number) => void) | undefined;
}) {
  const { photo, shareToken } = props;
  const signedIn = useAuth((s) => s.session !== null);
  const queryClient = useQueryClient();
  const comments = useQuery({
    queryKey: ['comments', photo.id],
    queryFn: () => api<Comment[]>(`/photos/${photo.id}/comments`, { shareToken }),
  });
  const add = useMutation({
    mutationFn: (body: string) =>
      api(`/photos/${photo.id}/comments`, { method: 'POST', body: JSON.stringify({ body }), shareToken }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['comments', photo.id] }),
  });
  const download = useMutation({
    mutationFn: () => api<{ url: string }>(`/photos/${photo.id}/download`, { shareToken }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const remove = useMutation({
    mutationFn: () => api(`/photos/${photo.id}`, { method: 'DELETE' }),
    onSuccess: props.onDeleted,
  });

  const { onStep } = props;
  useEffect(() => {
    if (!onStep) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft') onStep(-1);
      if (e.key === 'ArrowRight') onStep(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onStep]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    add.mutate(String(new FormData(form).get('body')), { onSuccess: () => form.reset() });
  }

  return (
    <Dialog open onClose={props.onClose} title="Photo" wide>
      <img src={photo.previewUrl ?? ''} alt="" className="max-h-[60vh] w-full rounded-2xl object-contain" />
      <div className="my-3 flex gap-2">
        {onStep && (
          <>
            <Button size="sm" variant="secondary" aria-label="Previous photo" onClick={() => onStep(-1)}>
              <ChevronLeft size={14} />
            </Button>
            <Button size="sm" variant="secondary" aria-label="Next photo" onClick={() => onStep(1)}>
              <ChevronRight size={14} />
            </Button>
          </>
        )}
        <Button size="sm" onClick={() => download.mutate()}>
          <Download size={14} /> Download
        </Button>
        {props.canManage && (
          <Button size="sm" variant="secondary" onClick={() => window.confirm('Delete this photo?') && remove.mutate()}>
            <Trash2 size={14} /> Delete
          </Button>
        )}
      </div>
      <ErrorText error={download.error ?? remove.error ?? add.error ?? comments.error} />
      <ul className="space-y-2">
        {comments.data?.map((c) => (
          <CommentItem key={c.id} comment={c} shareToken={shareToken} />
        ))}
      </ul>
      {signedIn ? (
        <form onSubmit={submit} className="mt-3 flex gap-2">
          <Input name="body" placeholder="Add a comment" aria-label="Comment" required maxLength={500} />
          <Button disabled={add.isPending}>Post</Button>
        </form>
      ) : (
        <p className="mt-3 text-sm text-mute">
          <Link to="/login" className="text-accent">
            Sign in
          </Link>{' '}
          to comment.
        </p>
      )}
    </Dialog>
  );
}
