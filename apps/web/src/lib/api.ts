import type {
  AuthSessionResponse,
  AutomationQueueItem,
  BusinessSummary,
  CreateIssueInput,
  CreateJobInput,
  DecideIssueInput,
  HealthResponse,
  JobDetail,
  JobSummary,
  PublicQuoteInfo,
  PublicTrackerPayload,
  SubmitQuoteInput,
  SubmitQuoteResponse,
  UpdateBusinessSettingsInput,
  UpdateInvoiceInput,
  UpdateStageInput,
  UploadPhotoResponse,
} from '@crm/shared';

const API_BASE = import.meta.env.VITE_API_URL ?? '';
const TOKEN_STORAGE_KEY = 'crm_bearer_token';

/**
 * Web browsers use strict HttpOnly cookies (token never exposed to JS storage).
 * Packaged Capacitor / Tauri wrappers run on local origins and use Bearer tokens.
 */
export function isNativeWrapper(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  const host = window.location.hostname;
  return (
    proto === 'capacitor:' ||
    proto === 'tauri:' ||
    host === 'tauri.localhost' ||
    import.meta.env.VITE_AUTH_MODE === 'bearer'
  );
}

export function getStoredToken(): string | null {
  if (!isNativeWrapper()) return null;
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  if (!isNativeWrapper()) return;
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getStoredToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => apiFetch<HealthResponse>('/api/health'),
  me: () => apiFetch<AuthSessionResponse>('/api/auth/me'),
  login: async (email: string, password: string): Promise<AuthSessionResponse> => {
    const authMode = isNativeWrapper() ? 'bearer' : 'cookie';
    const res = await apiFetch<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Auth-Mode': authMode },
      body: JSON.stringify({ email, password }),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },
  logout: async (): Promise<void> => {
    try {
      await apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setStoredToken(null);
    }
  },
  jobs: {
    list: async (params?: { status?: string; q?: string }): Promise<JobSummary[]> => {
      const sp = new URLSearchParams();
      if (params?.status && params.status !== 'all') sp.set('status', params.status);
      if (params?.q?.trim()) sp.set('q', params.q.trim());
      const qs = sp.toString();
      const res = await apiFetch<{ jobs: JobSummary[] }>(`/api/jobs${qs ? `?${qs}` : ''}`);
      return res.jobs;
    },
    get: (id: string) => apiFetch<JobDetail>(`/api/jobs/${encodeURIComponent(id)}`),
    create: (input: CreateJobInput) =>
      apiFetch<JobDetail>('/api/jobs', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    updateStage: (id: string, input: UpdateStageInput) =>
      apiFetch<JobDetail>(`/api/jobs/${encodeURIComponent(id)}/stage`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    createIssue: (id: string, input: CreateIssueInput) =>
      apiFetch<JobDetail>(`/api/jobs/${encodeURIComponent(id)}/issues`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    updateInvoice: (id: string, input: UpdateInvoiceInput) =>
      apiFetch<JobDetail>(`/api/jobs/${encodeURIComponent(id)}/invoice`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    sendInvoice: (id: string) =>
      apiFetch<JobDetail>(`/api/jobs/${encodeURIComponent(id)}/invoice/send`, {
        method: 'POST',
      }),
  },
  uploads: {
    photo: (blob: Blob, contentType: string) =>
      apiFetch<UploadPhotoResponse>('/api/uploads/photo', {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body: blob,
      }),
  },
  public: {
    track: (token: string) =>
      apiFetch<PublicTrackerPayload>(`/api/public/track/${encodeURIComponent(token)}`),
    decideIssue: (token: string, issueId: string, input: DecideIssueInput) =>
      apiFetch<{ ok: boolean; status: string }>(
        `/api/public/track/${encodeURIComponent(token)}/issues/${encodeURIComponent(issueId)}/decide`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),
    quoteInfo: (slug: string) =>
      apiFetch<PublicQuoteInfo>(`/api/public/quote/${encodeURIComponent(slug)}`),
    submitQuote: (slug: string, input: SubmitQuoteInput) =>
      apiFetch<SubmitQuoteResponse>(`/api/public/quote/${encodeURIComponent(slug)}`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
  },
  automations: {
    list: async (): Promise<AutomationQueueItem[]> => {
      const res = await apiFetch<{ items: AutomationQueueItem[] }>('/api/automations');
      return res.items;
    },
    runDue: () =>
      apiFetch<{
        processed: number;
        sent: number;
        cancelled: number;
        deferred: number;
        failed: number;
      }>('/api/automations/run-due', { method: 'POST' }),
  },
  business: {
    updateSettings: (input: UpdateBusinessSettingsInput) =>
      apiFetch<{ business: BusinessSummary }>('/api/business/settings', {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
  },
};

export function buildQuoteUrl(slug: string): string {
  if (typeof window === 'undefined') return `/quote/${slug}`;
  return `${window.location.origin}/quote/${slug}`;
}

export function formatMoney(cents: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toFixed(2)}`;
  }
}

export function buildTrackerUrl(publicToken: string): string {
  if (typeof window === 'undefined') return `/t/${publicToken}`;
  return `${window.location.origin}/t/${publicToken}`;
}

export function buildSmsDeepLink(phone: string | null, body: string): string {
  const clean = phone ? phone.replace(/[^\d+]/g, '') : '';
  return `sms:${clean}?&body=${encodeURIComponent(body)}`;
}

export function buildWhatsAppDeepLink(phone: string | null, body: string): string {
  const digits = phone ? phone.replace(/[^\d]/g, '') : '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
}
