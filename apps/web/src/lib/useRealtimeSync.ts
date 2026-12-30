import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SyncEvent } from '@crm/shared';
import { getStoredToken } from './api';

export type SyncStatus = 'live' | 'reconnecting' | 'offline';

function buildSyncWebSocketUrl(publicToken?: string): string {
  const apiBase = import.meta.env.VITE_API_URL as string | undefined;
  let wsBase: string;
  if (apiBase) {
    wsBase = apiBase.replace(/^http/i, 'ws');
  } else {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsBase = `${proto}//${window.location.host}`;
  }
  const sp = new URLSearchParams();
  if (publicToken) {
    sp.set('token', publicToken);
  } else {
    const bearer = getStoredToken();
    if (bearer) sp.set('session', bearer);
  }
  const qs = sp.toString();
  return `${wsBase}/api/sync${qs ? `?${qs}` : ''}`;
}

/**
 * Connects to Cloudflare Durable Object WebSocket room for <1s sync across
 * Mobile, Tablet, Desktop, and Customer Tracker. Falls back cleanly on disconnect.
 */
export function useRealtimeSync(opts: { enabled: boolean; publicToken?: string }): SyncStatus {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<SyncStatus>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting',
  );

  useEffect(() => {
    if (!opts.enabled || typeof window === 'undefined') return;

    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;

    const clearTimers = () => {
      if (retryTimer) window.clearTimeout(retryTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      retryTimer = null;
      pingTimer = null;
    };

    const connect = () => {
      if (disposed) return;
      if (!navigator.onLine) {
        setStatus('offline');
        return;
      }
      setStatus('reconnecting');
      const url = buildSyncWebSocketUrl(opts.publicToken);
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setStatus('live');
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 30_000);
      };

      ws.onmessage = (ev) => {
        if (ev.data === 'pong') return;
        try {
          const msg = JSON.parse(String(ev.data)) as SyncEvent;
          if (msg.type === 'connected') return;
          if (opts.publicToken) {
            queryClient.invalidateQueries({ queryKey: ['tracker', opts.publicToken] });
          } else {
            queryClient.invalidateQueries({ queryKey: ['jobs'] });
            if (msg.job_id) {
              queryClient.invalidateQueries({ queryKey: ['job', msg.job_id] });
            }
          }
        } catch {
          // Ignore malformed ping frames
        }
      };

      ws.onclose = () => {
        clearTimers();
        if (disposed) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = Math.min(15_000, 1000 * Math.pow(2, attempt));
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const onOnline = () => {
      attempt = 0;
      connect();
      queryClient.invalidateQueries();
    };
    const onOffline = () => {
      setStatus('offline');
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    connect();

    return () => {
      disposed = true;
      clearTimers();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      ws?.close();
    };
  }, [opts.enabled, opts.publicToken, queryClient]);

  return status;
}
