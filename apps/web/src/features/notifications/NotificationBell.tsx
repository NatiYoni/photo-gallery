import type { Notification } from '@gallery/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { create } from 'zustand';
import { toast } from '@/components/toast';
import { API_URL, api, supabase } from '@/lib/api';

const useNotifications = create<{ items: Notification[] }>(() => ({ items: [] }));

export function NotificationBell({ userId }: { userId: string }) {
  const items = useNotifications((s) => s.items);
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const unread = items.filter((n) => !n.read).length;

  useEffect(() => {
    useNotifications.setState({ items: [] });
    const load = () =>
      api<Notification[]>('/notifications')
        .then((loaded) => useNotifications.setState({ items: loaded }))
        .catch(console.error);
    const socket = io(API_URL, {
      // A function, so reconnects use a fresh token.
      auth: (send) => void supabase.auth.getSession().then(({ data }) => send({ token: data.session?.access_token })),
    });
    socket.on('connect', load); // also recovers anything missed while offline
    socket.on('notification', (n: Notification) => {
      useNotifications.setState((s) => ({ items: [n, ...s.items] }));
      if (n.type.startsWith('photo.')) void queryClient.invalidateQueries({ queryKey: ['photos'] });
    });
    void load();
    return () => void socket.disconnect();
  }, [userId, queryClient]);

  async function toggle() {
    setOpen(!open);
    if (!open && unread > 0) {
      await api('/notifications/read', { method: 'POST' });
      useNotifications.setState((s) => ({ items: s.items.map((n) => ({ ...n, read: true })) }));
    }
  }

  async function clear() {
    try {
      await api('/notifications', { method: 'DELETE' });
      // Alerts that arrived while the list was open are unread and stay on the server too.
      useNotifications.setState((s) => ({ items: s.items.filter((n) => !n.read) }));
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  }

  return (
    <div className="relative">
      <button onClick={() => void toggle()} aria-label={`Notifications, ${unread} unread`} className="relative cursor-pointer p-2">
        <Bell size={18} />
        {unread > 0 && (
          <span aria-hidden className="absolute right-0 top-0 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="absolute right-0 mt-2 max-h-80 w-72 overflow-y-auto whitespace-normal break-words rounded-2xl bg-white p-2 shadow-2xl ring-1 ring-black/5"
          >
            {items.length === 0 && <li className="p-3 text-sm text-mute">No notifications yet.</li>}
            {items.some((n) => n.read) && (
              <li className="text-right">
                <button onClick={() => void clear()} className="cursor-pointer px-3 py-1 text-xs text-accent">
                  Clear read
                </button>
              </li>
            )}
            {items.map((n) => (
              <li key={n.id} className="rounded-xl p-3 text-sm hover:bg-mist">
                {n.message}
                <span className="block text-xs text-mute">{new Date(n.created_at).toLocaleString()}</span>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
