import type { Session } from '@supabase/supabase-js';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { create } from 'zustand';
import { Button, Card, ErrorText, Input, PasswordInput } from '@/components/ui';
import { supabase } from '@/lib/api';

export const useAuth = create<{ session: Session | null; ready: boolean }>(() => ({ session: null, ready: false }));
supabase.auth.onAuthStateChange((event, session) => {
  useAuth.setState({ session, ready: true });
  // Supabase opens the start page instead when /reset-password is not in its list of redirect URLs.
  if (event === 'PASSWORD_RECOVERY' && window.location.pathname !== '/reset-password') window.location.replace('/reset-password');
});

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <p className="p-10 text-center text-mute">Loading…</p>;
  return session ? children : <Navigate to="/login" state={{ from: location.pathname }} replace />;
}

export function LoginPage() {
  const session = useAuth((s) => s.session);
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/albums';
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  if (session) return <Navigate to={from} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    setBusy(true);
    setError(null);
    const result = signup
      ? await supabase.auth.signUp({ email, password, options: { data: { name: String(form.get('name')) } } })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (result.error) setError(result.error);
    else if (signup && !result.data.session) setInfo('Check your e-mail to confirm your account.');
  }

  return (
    <Card className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-6 text-center text-3xl font-semibold">{signup ? 'Create account' : 'Sign in'}</h1>
      <form onSubmit={submit} className="space-y-3">
        {signup && <Input name="name" placeholder="Your name" aria-label="Name" required maxLength={60} />}
        <Input name="email" type="email" placeholder="E-mail" aria-label="E-mail" required />
        <PasswordInput name="password" placeholder="Password" aria-label="Password" required minLength={8} />
        <ErrorText error={error} />
        {info && <p className="text-sm text-mute">{info}</p>}
        <Button className="w-full" disabled={busy}>
          {signup ? 'Sign up' : 'Sign in'}
        </Button>
      </form>
      <Button variant="ghost" className="mt-3 w-full" onClick={() => setSignup(!signup)}>
        {signup ? 'I already have an account' : 'Create an account'}
      </Button>
      {!signup && (
        <p className="mt-3 text-center text-sm">
          <Link to="/forgot-password" className="text-accent">
            Forgot password?
          </Link>
        </p>
      )}
    </Card>
  );
}
