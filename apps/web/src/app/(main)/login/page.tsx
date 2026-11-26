'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { DEMO_PASSWORD, DEMO_USERS } from '@wizico/shared';
import { useAuth } from '@/lib/auth';
import { ApiError } from '@/lib/api';

function LoginForm() {
  const { login, session } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next') || '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session) router.replace(next.startsWith('/') ? next : '/');
  }, [session, next, router]);

  const submit = async (e?: React.FormEvent, creds?: { email: string; password: string }) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(creds?.email ?? email, creds?.password ?? password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      <div>
        <p className="font-mono text-xs tracking-[0.3em] text-accent">/// COLLAB TODO</p>
        <h1 className="mt-2 text-2xl font-bold">Sign in</h1>
      </div>
      <form onSubmit={submit} className="card flex flex-col gap-3 p-5">
        <input
          className="input"
          type="email"
          placeholder="Email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <input
          className="input"
          type="password"
          placeholder="Password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <div className="card p-4">
        <p className="mb-3 text-xs text-muted">
          Seeded demo users (password <code className="font-mono">{DEMO_PASSWORD}</code>):
        </p>
        <div className="flex gap-2">
          {DEMO_USERS.map((u) => (
            <button
              key={u.id}
              className="btn flex-1"
              disabled={busy}
              onClick={() => submit(undefined, { email: u.email, password: DEMO_PASSWORD })}
            >
              {u.name}
            </button>
          ))}
        </div>
      </div>
      <Link href="/demo" className="text-center text-sm text-accent hover:underline">
        Or open the split-screen demo (Alice + Bob side by side) →
      </Link>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
