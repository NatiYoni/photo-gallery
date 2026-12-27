import { AnimatePresence, motion } from 'motion/react';
import { create } from 'zustand';

interface Toast {
  id: number;
  message: string;
  kind: 'success' | 'error';
}

const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }));
let nextId = 0;

export function toast(message: string, kind: Toast['kind'] = 'success') {
  const id = ++nextId;
  useToasts.setState((s) => ({ items: [...s.items, { id, message, kind }] }));
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), 4000);
}

export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex flex-col items-center gap-2 px-4">
      <AnimatePresence>
        {items.map((t) => (
          <motion.p
            key={t.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className={`rounded-full px-5 py-3 text-sm text-white shadow-xl ${t.kind === 'error' ? 'bg-red-600' : 'bg-ink'}`}
          >
            {t.message}
          </motion.p>
        ))}
      </AnimatePresence>
    </div>
  );
}
