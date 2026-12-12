import React, { useEffect, useState } from 'react';
import { Sparkles, ShieldCheck, Users, Cpu, ArrowRight, KeyRound } from 'lucide-react';
import type { UserProfile } from '@openboard/shared';
import { api, ApiError } from '../lib/api.js';

interface AuthScreenProps {
  onAuthenticated: (user: UserProfile) => void;
  returnTo?: string;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated, returnTo }) => {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [guestName, setGuestName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [ssoProviders, setSsoProviders] = useState<
    Array<{ workspaceId: string; workspaceName: string; workspaceSlug: string; domain: string | null }>
  >([]);

  useEffect(() => {
    void api.oidcProviders().then((res) => setSsoProviders(res.providers)).catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'register'
          ? await api.register(name || email.split('@')[0] || 'Student', email, password)
          : await api.login(email, password);
      onAuthenticated(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.data?.ssoWorkspaceSlug) {
        setError(`${err.message} Click Workspace SSO below to continue.`);
      } else {
        setError((err as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleGuest() {
    setError('');
    setLoading(true);
    try {
      const res = await api.guest(guestName.trim() || undefined);
      onAuthenticated(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white flex flex-col lg:flex-row">
      <div className="lg:w-1/2 p-8 lg:p-16 flex flex-col justify-between">
        <div>
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-semibold mb-6">
            <Sparkles className="w-3.5 h-3.5" />
            100% Free Forever • All Pro & Business Benefits Unlocked
          </div>
          <h1 className="text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">
            OpenBoard Studio
          </h1>
          <p className="mt-4 text-slate-300 text-lg max-w-xl leading-relaxed">
            Real-time infinite canvas built for deep study, system architecture, agile delivery, and live team workshops — zero seat caps, zero AI credit walls.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-10 max-w-xl">
            {[
              { icon: Users, title: 'Unlimited Workspaces & Guests', desc: 'Live CRDT collaboration, User Groups, polls, quizzes & dot voting.' },
              { icon: Cpu, title: 'Multi-Step AI & MCP Server', desc: 'Free local Ollama + BYOK AI workflows & Claude/ChatGPT MCP server.' },
              { icon: ShieldCheck, title: 'Enterprise SSO & Two-Way Sync', desc: 'OIDC Single Sign-On plus two-way Jira, Azure DevOps & Sandbox sync.' },
              { icon: KeyRound, title: 'Study Superpowers Built-In', desc: 'KaTeX math, spaced-repetition flashcards, PDF slide annotation & Pomodoro.' },
            ].map((item) => (
              <div key={item.title} className="p-4 rounded-2xl bg-white/5 border border-white/10 backdrop-blur">
                <item.icon className="w-5 h-5 text-indigo-300 mb-2" />
                <div className="font-semibold text-sm text-white">{item.title}</div>
                <div className="text-xs text-slate-300 mt-1 leading-relaxed">{item.desc}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-10 text-xs text-slate-400">
          Self-hostable production workspace • Real-time Yjs CRDT + WebSockets + MCP
        </div>
      </div>

      <div className="lg:w-1/2 flex items-center justify-center p-6 lg:p-12 bg-slate-50 text-slate-900 lg:rounded-l-[2.5rem]">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-slate-200/80 p-8">
          <div className="flex rounded-xl bg-slate-100 p-1 mb-6">
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Create Free Account
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Sign In
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@university.edu"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition disabled:opacity-60"
            >
              {mode === 'register' ? 'Launch My Free Studio' : 'Sign In'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {ssoProviders.length > 0 && (
            <div className="mt-5 pt-5 border-t border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Single Sign-On (OIDC)</div>
              {ssoProviders.map((p) => (
                <a
                  key={p.workspaceSlug}
                  href={`/api/auth/oidc/login?workspaceSlug=${encodeURIComponent(p.workspaceSlug)}&returnTo=${encodeURIComponent(returnTo || '/')}`}
                  className="w-full py-2 px-3 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4 text-indigo-600" />
                  Continue with {p.workspaceName} SSO {p.domain ? `(@${p.domain})` : ''}
                </a>
              ))}
            </div>
          )}

          <div className="mt-6 pt-5 border-t border-slate-200">
            <div className="text-xs font-semibold text-slate-500 mb-2">Quick Guest Access (No Account Needed)</div>
            <div className="flex gap-2">
              <input
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Display name (optional)"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                disabled={loading}
                onClick={handleGuest}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition"
              >
                Join as Guest
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
