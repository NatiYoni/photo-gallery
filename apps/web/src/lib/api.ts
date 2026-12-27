import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  import.meta.env.SUPABASE_URL as string,
  import.meta.env.SUPABASE_PUBLISHABLE_KEY as string,
);
export const API_URL = (import.meta.env.API_URL as string | undefined) ?? 'http://localhost:3000';

export async function api<T>(path: string, init: RequestInit & { shareToken?: string | undefined } = {}): Promise<T> {
  const { shareToken, ...options } = init;
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(options.headers);
  if (data.session) headers.set('authorization', `Bearer ${data.session.access_token}`);
  if (shareToken) headers.set('x-share-token', shareToken);
  if (typeof options.body === 'string') headers.set('content-type', 'application/json');
  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  if (!res.ok) {
    const error = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(error?.message ?? `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get('content-type')?.includes('application/json');
  return (isJson ? res.json() : res.blob()) as Promise<T>;
}
