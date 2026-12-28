import type { Reactions } from '@gallery/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '../auth/auth';

const CHOICES = [
  { value: 'like', label: 'Like', count: 'likes', Icon: ThumbsUp },
  { value: 'dislike', label: 'Dislike', count: 'dislikes', Icon: ThumbsDown },
] as const;

/** Like and dislike with their counts. Shown for photos in public albums only. */
export function ReactionButtons({ photoId, shareToken }: { photoId: string; shareToken?: string | undefined }) {
  const userId = useAuth((s) => s.session?.user.id);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const url = `/photos/${photoId}/reactions`;
  const queryKey = ['reactions', photoId, userId];
  const reactions = useQuery({ queryKey, queryFn: () => api<Reactions>(url, { shareToken }) });
  const react = useMutation({
    mutationFn: (value: Reactions['mine']) => api<Reactions>(url, { method: 'POST', body: JSON.stringify({ value }), shareToken }),
    onSuccess: (saved) => queryClient.setQueryData(queryKey, saved),
    onError: (error) => toast(error.message, 'error'),
  });

  const { data } = reactions;
  if (!data?.allowed) return null;
  return CHOICES.map(({ value, label, count, Icon }) => {
    const chosen = data.mine === value;
    return (
      <Button
        key={value}
        size="sm"
        variant="secondary"
        aria-label={`${label}, ${data[count]}`}
        aria-pressed={chosen}
        disabled={react.isPending}
        // Clicking the chosen one again takes it back.
        onClick={() => (userId ? react.mutate(chosen ? null : value) : void navigate('/login', { state: { from: pathname } }))}
      >
        <Icon size={14} className={chosen ? 'fill-accent text-accent' : ''} /> {data[count]}
      </Button>
    );
  });
}
