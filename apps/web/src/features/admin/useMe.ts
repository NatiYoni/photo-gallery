import type { Role } from '@gallery/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '../auth/auth';

/** The signed-in user's role. Only for showing or hiding things: the server checks every admin request itself. */
export function useMe() {
  const userId = useAuth((s) => s.session?.user.id);
  return useQuery({
    queryKey: ['me', userId],
    queryFn: () => api<{ id: string; role: Role }>('/me'),
    enabled: userId !== undefined,
    staleTime: 60_000,
  });
}
