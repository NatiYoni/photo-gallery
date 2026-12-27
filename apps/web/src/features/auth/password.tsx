import { useMutation } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from '@/components/toast';
import { Button, Card, ErrorText, Input, PasswordInput } from '@/components/ui';
import { supabase } from '@/lib/api';
import { useAuth } from './auth';

export function ForgotPasswordPage() {
  const send = useMutation({
    mutationFn: async (email: string) => {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });
      if (error) throw error;
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send.mutate(String(new FormData(event.currentTarget).get('email')));
  }

  return (
    <Card className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-6 text-center text-3xl font-semibold">Forgot password</h1>
      {send.isSuccess ? (
        // Same answer for every address, so the page does not reveal who has an account.
        <p className="text-sm text-mute">If this address has an account, we have sent a link to it.</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Input name="email" type="email" placeholder="E-mail" aria-label="E-mail" autoComplete="email" required />
          <ErrorText error={send.error} />
          <Button className="w-full" disabled={send.isPending}>
            Send link
          </Button>
        </form>
      )}
      <Button asChild variant="ghost" className="mt-3 w-full">
        <Link to="/login">Back to sign in</Link>
      </Button>
    </Card>
  );
}

/** Opened by the link in the e-mail, which also signs the user in. */
export function ResetPasswordPage() {
  const { session, ready } = useAuth();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn: async (password: string) => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast('Password changed');
      await navigate('/albums', { replace: true });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(String(new FormData(event.currentTarget).get('password')));
  }

  if (!ready) return <p className="p-10 text-center text-mute">Loading…</p>;
  return (
    <Card className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-6 text-center text-3xl font-semibold">New password</h1>
      {session ? (
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm text-mute">For {session.user.email}</p>
          <PasswordInput name="password" placeholder="New password" aria-label="New password" autoComplete="new-password" required minLength={8} />
          <ErrorText error={save.error} />
          <Button className="w-full" disabled={save.isPending}>
            Save password
          </Button>
        </form>
      ) : (
        <>
          <p className="text-sm text-mute">This link does not work any more. Links can be used once and expire after a while.</p>
          <Button asChild className="mt-4 w-full">
            <Link to="/forgot-password">Ask for a new link</Link>
          </Button>
        </>
      )}
    </Card>
  );
}
