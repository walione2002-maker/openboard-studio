import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import type { BoardSummary, UserProfile } from '@openboard/shared';
import { api, ApiError } from './lib/api.js';
import { AuthScreen } from './components/AuthScreen.js';
import { Dashboard } from './components/Dashboard.js';
import { BoardCanvas } from './canvas/BoardCanvas.js';

function parseRoute(): { kind: 'home' | 'board' | 'share'; id?: string } {
  const p = window.location.pathname;
  const boardMatch = p.match(/^\/boards\/([^/]+)$/);
  if (boardMatch && boardMatch[1]) return { kind: 'board', id: boardMatch[1] };
  const shareMatch = p.match(/^\/share\/([^/]+)$/);
  if (shareMatch && shareMatch[1]) return { kind: 'share', id: shareMatch[1] };
  return { kind: 'home' };
}

export const App: React.FC = () => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [route, setRoute] = useState(parseRoute);

  const [activeBoard, setActiveBoard] = useState<BoardSummary | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [passcodePrompt, setPasscodePrompt] = useState<{ boardId: string; shareToken: string; title: string } | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [routeError, setRouteError] = useState('');

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    void api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!authChecked) return;
    if (route.kind === 'home') {
      setActiveBoard(null);
      setShareToken(null);
      setPasscodePrompt(null);
      setRouteError('');
      return;
    }

    if (route.kind === 'share' && route.id) {
      void openSharedLink(route.id);
    } else if (route.kind === 'board' && route.id && user) {
      void openBoardById(route.id, null);
    }
  }, [authChecked, route, user?.id]);

  async function openSharedLink(token: string) {
    setRouteError('');
    try {
      const info = await api.resolveShare(token);
      if (!user) {
        // Automatically create a seamless guest collaborator session so share links work immediately!
        const guestRes = await api.guest(`Guest-${Math.floor(100 + Math.random() * 900)}`);
        setUser(guestRes.user);
      }
      if (info.requiresPasscode) {
        setPasscodePrompt({ boardId: info.boardId, shareToken: token, title: info.title });
        return;
      }
      setShareToken(token);
      const bRes = await api.getBoard(info.boardId, token);
      setActiveBoard(bRes.board);
    } catch (err) {
      setRouteError((err as Error).message);
    }
  }

  async function openBoardById(boardId: string, token: string | null) {
    setRouteError('');
    try {
      const res = await api.getBoard(boardId, token);
      setActiveBoard(res.board);
    } catch (err) {
      if (err instanceof ApiError && err.data?.requiresPasscode && token) {
        setPasscodePrompt({ boardId, shareToken: token, title: String(err.data.boardTitle || 'Protected Board') });
      } else {
        setRouteError((err as Error).message);
      }
    }
  }

  function navigate(path: string) {
    window.history.pushState({}, '', path);
    setRoute(parseRoute());
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white text-sm font-semibold">
        Loading OpenBoard Studio...
      </div>
    );
  }

  if (passcodePrompt) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setRouteError('');
            try {
              await api.unlockBoard(passcodePrompt.boardId, passcodePrompt.shareToken, passcodeInput);
              const tok = passcodePrompt.shareToken;
              const bid = passcodePrompt.boardId;
              setPasscodePrompt(null);
              setPasscodeInput('');
              setShareToken(tok);
              await openBoardById(bid, tok);
            } catch (err) {
              setRouteError((err as Error).message);
            }
          }}
          className="bg-white rounded-2xl p-6 w-full max-w-sm space-y-4 shadow-2xl"
        >
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <Lock className="w-5 h-5 text-indigo-600" />
            Enter Passcode for “{passcodePrompt.title}”
          </div>
          {routeError && <div className="text-xs text-rose-600 font-medium">{routeError}</div>}
          <input
            type="password"
            required
            autoFocus
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
            placeholder="Board passcode"
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
          />
          <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white font-semibold text-sm">
            Unlock & Join Live Board
          </button>
        </form>
      </div>
    );
  }

  if (routeError) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 gap-4 text-center">
        <div className="text-lg font-bold text-slate-900">Unable to open board</div>
        <div className="text-sm text-rose-600">{routeError}</div>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(u) => setUser(u)}
        returnTo={window.location.pathname}
      />
    );
  }

  if (activeBoard) {
    return (
      <BoardCanvas
        board={activeBoard}
        user={user}
        shareToken={shareToken}
        onBack={() => navigate('/')}
        onBoardUpdated={(b) => setActiveBoard(b)}
      />
    );
  }

  return (
    <Dashboard
      user={user}
      onLogout={async () => {
        await api.logout();
        setUser(null);
        navigate('/');
      }}
      onOpenBoard={(boardId) => navigate(`/boards/${boardId}`)}
    />
  );
};
