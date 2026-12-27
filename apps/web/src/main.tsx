import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { motion, MotionConfig } from 'motion/react';
import { Component, lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation, useParams } from 'react-router';
import { Toaster } from '@/components/toast';
import { ErrorText, Skeleton } from '@/components/ui';
import { api, supabase } from '@/lib/api';
import { useMe } from './features/admin/useMe';
import { LoginPage, RequireAuth, useAuth } from './features/auth/auth';
import { ForgotPasswordPage, ResetPasswordPage } from './features/auth/password';
import { Home } from './features/home/Home';
import { NotificationBell } from './features/notifications/NotificationBell';
import './index.css';

const AlbumsPage = lazy(() => import('./features/albums/AlbumsPage').then((m) => ({ default: m.AlbumsPage })));
const ExplorePage = lazy(() => import('./features/albums/AlbumsPage').then((m) => ({ default: m.ExplorePage })));
const AlbumPage = lazy(() => import('./features/photos/AlbumPage').then((m) => ({ default: m.AlbumPage })));
const ReportsPage = lazy(() => import('./features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const AdminPage = lazy(() => import('./features/admin/AdminPage').then((m) => ({ default: m.AdminPage })));

const queryClient = new QueryClient();
// Never show one account's cached data to the next.
supabase.auth.onAuthStateChange((event) => event === 'SIGNED_OUT' && queryClient.clear());

function Nav() {
  const session = useAuth((s) => s.session);
  const isAdmin = useMe().data?.role === 'admin';
  return (
    <nav className="sticky top-0 z-30 border-b border-black/5 bg-white/70 backdrop-blur-xl">
      <div className="mx-auto flex h-12 max-w-6xl items-center gap-2 whitespace-nowrap px-4 text-xs sm:gap-5 sm:text-sm">
        <Link to="/" className="mr-auto font-semibold">
          Photo Gallery
        </Link>
        <NavLink to="/explore">Explore</NavLink>
        {session ? (
          <>
            <NavLink to="/albums">Albums</NavLink>
            <NavLink to="/reports">Reports</NavLink>
            {isAdmin && <NavLink to="/admin">Admin</NavLink>}
            <NotificationBell userId={session.user.id} />
            <button className="cursor-pointer" onClick={() => void supabase.auth.signOut()}>
              Sign out
            </button>
          </>
        ) : (
          <NavLink to="/login">Sign in</NavLink>
        )}
      </div>
    </nav>
  );
}

function SharedPage() {
  const token = useParams().token ?? '';
  const link = useQuery({
    queryKey: ['shared', token],
    queryFn: () => api<{ albumId: string }>(`/shared/${encodeURIComponent(token)}`),
    retry: false,
  });
  if (link.error) return <ErrorText error={link.error} />;
  return link.data ? <AlbumPage albumId={link.data.albumId} shareToken={token} /> : <p>Loading…</p>;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p className="text-center">Something went wrong. Reload the page.</p> : this.props.children;
  }
}

function App() {
  const location = useLocation();
  return (
    <>
      <Nav />
      <motion.main key={location.pathname} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-6xl px-4 py-10">
        <ErrorBoundary>
          <Suspense fallback={<Skeleton className="h-64" />}>
            <Routes location={location}>
              <Route path="/" element={<Home />} />
              <Route path="/explore" element={<ExplorePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/s/:token" element={<SharedPage />} />
              <Route path="/albums" element={<RequireAuth><AlbumsPage /></RequireAuth>} />
              <Route path="/albums/:id" element={<AlbumPage />} />
              <Route path="/reports" element={<RequireAuth><ReportsPage /></RequireAuth>} />
              <Route path="/admin" element={<RequireAuth><AdminPage /></RequireAuth>} />
              <Route path="*" element={<p>Page not found.</p>} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </motion.main>
      <footer className="border-t border-black/5 py-8 text-center text-xs text-mute">
        © {new Date().getFullYear()} Photo Gallery
      </footer>
      <Toaster />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
