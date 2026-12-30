import { useState, type FormEvent } from 'react';
import { Car, Lock, Mail, Sparkles } from 'lucide-react';
import type { AuthSessionResponse } from '@crm/shared';
import { api } from '../lib/api';

interface LoginPageProps {
  onSuccess: (session: AuthSessionResponse) => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = await api.login(email, password);
      onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  }

  function fillDemo(role: 'owner' | 'tech') {
    setEmail(role === 'owner' ? 'owner@apexdetail.demo' : 'tech@apexdetail.demo');
    setPassword(role === 'owner' ? 'DemoOwner!2026' : 'DemoTech!2026');
    setError(null);
  }

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col justify-center px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3 text-white">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500 text-slate-950 shadow-lg">
            <Car className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Apex Detailing CRM</h1>
            <p className="text-xs text-slate-400">Shop Floor • Mobile • Tablet • Desktop</p>
          </div>
        </div>

        <div className="rounded-2xl bg-white p-6 shadow-xl sm:p-8">
          <h2 className="text-lg font-semibold text-slate-900">Sign in to your shop</h2>
          <p className="mt-1 text-sm text-slate-500">
            Update bays, send live car trackers, and manage approvals.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-700">
                Shop Email
              </label>
              <div className="relative mt-1.5">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@apexdetail.demo"
                  className="touch-target w-full rounded-xl border border-slate-300 bg-slate-50 pl-11 pr-4 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-slate-700">
                Password
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                <input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="touch-target w-full rounded-xl border border-slate-300 bg-slate-50 pl-11 pr-4 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="touch-target w-full rounded-xl bg-amber-500 px-4 py-3 text-base font-semibold text-slate-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.99] disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          {import.meta.env.DEV && (
            <div className="mt-6 border-t border-slate-100 pt-4">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                Local Demo Quick-Fill (Dev Only)
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fillDemo('owner')}
                  className="touch-target rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Fill Owner
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('tech')}
                  className="touch-target rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Fill Technician
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
