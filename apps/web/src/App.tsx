import { useEffect, useState } from 'react';
import type { AuthSessionResponse } from '@crm/shared';
import { api, getStoredToken, setStoredToken } from './lib/api';
import { DashboardShell } from './pages/DashboardShell';
import { LiveTrackerPage } from './pages/LiveTrackerPage';
import { LoginPage } from './pages/LoginPage';
import { QuotePage } from './pages/QuotePage';

function usePathname(): [string, (to: string) => void] {
  const [path, setPath] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (to: string) => {
    if (to === window.location.pathname) return;
    window.history.pushState({}, '', to);
    setPath(to);
  };

  return [path, navigate];
}

export function App() {
  const [path, navigate] = usePathname();
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [booting, setBooting] = useState(true);

  const trackerMatch = path.match(/^\/t\/([^/]+)$/);
  const trackerToken = trackerMatch ? decodeURIComponent(trackerMatch[1]) : null;
  const quoteMatch = path.match(/^\/quote\/([^/]+)$/);
  const quoteSlug = quoteMatch ? decodeURIComponent(quoteMatch[1]) : null;

  useEffect(() => {
    if (trackerToken || quoteSlug) {
      setBooting(false);
      return;
    }
    let active = true;
    api
      .me()
      .then((data) => {
        if (active) setSession(data);
      })
      .catch(() => {
        if (getStoredToken()) setStoredToken(null);
      })
      .finally(() => {
        if (active) setBooting(false);
      });
    return () => {
      active = false;
    };
  }, [trackerToken, quoteSlug]);

  if (trackerToken) {
    return (
      <LiveTrackerPage
        token={trackerToken}
        onBackToShop={session ? () => navigate('/app') : undefined}
      />
    );
  }

  if (quoteSlug) {
    return (
      <QuotePage
        slug={quoteSlug}
        onBackToShop={session ? () => navigate('/app') : undefined}
      />
    );
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center text-sm font-medium text-slate-300">
        Loading shop workspace...
      </div>
    );
  }

  if (!session) {
    return <LoginPage onSuccess={setSession} />;
  }

  return (
    <DashboardShell
      session={session}
      onLogout={() => setSession(null)}
      onBusinessUpdated={(updated) =>
        setSession((cur) => (cur ? { ...cur, business: updated } : cur))
      }
      onOpenTrackerPreview={(tok) => navigate(`/t/${encodeURIComponent(tok)}`)}
      onOpenQuoteForm={(slug) => navigate(`/quote/${encodeURIComponent(slug)}`)}
    />
  );
}

export default App;
