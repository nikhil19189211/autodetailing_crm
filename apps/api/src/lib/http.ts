import type { MiddlewareHandler } from 'hono';
import type { AppVariables, Env } from '../types';

export const SESSION_COOKIE_NAME = 'crm_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export function parseCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

export function isHttpsRequest(urlStr: string, forwardedProto?: string): boolean {
  if (forwardedProto?.toLowerCase() === 'https') return true;
  return urlStr.startsWith('https://');
}

export function buildSessionCookie(
  token: string,
  isSecure: boolean,
  isCrossOrigin = false,
): string {
  const sameSite = isSecure && isCrossOrigin ? 'SameSite=None' : 'SameSite=Lax';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    sameSite,
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie(isSecure: boolean, isCrossOrigin = false): string {
  const sameSite = isSecure && isCrossOrigin ? 'SameSite=None' : 'SameSite=Lax';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    sameSite,
    'Path=/',
    'Max-Age=0',
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

export function parseAllowedOrigins(raw?: string): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(email: string): boolean {
  return email.length >= 5 && email.length <= 254 && EMAIL_REGEX.test(email);
}

/**
 * Prevents Host-header poisoning in outbound emails and tracker links.
 * Always prefers configured PUBLIC_APP_URL, falling back only to allowlisted origins.
 */
export function resolvePublicAppOrigin(env: Env, requestUrl: string): string {
  if (env.PUBLIC_APP_URL) {
    return env.PUBLIC_APP_URL.replace(/\/+$/, '');
  }
  try {
    const reqOrigin = new URL(requestUrl).origin;
    const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    if (allowed.has(reqOrigin)) {
      return reqOrigin;
    }
  } catch {
    // Ignore malformed URL
  }
  return 'http://localhost:5173';
}

export const securityHeadersMiddleware: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(self), microphone=()');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
};

export const corsMiddleware: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  const origin = c.req.header('Origin');
  const allowed = parseAllowedOrigins(c.env.ALLOWED_ORIGINS);

  if (origin && allowed.has(origin)) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    c.header('Vary', 'Origin');
  }

  if (c.req.method === 'OPTIONS') {
    if (origin && !allowed.has(origin)) {
      return c.json({ error: 'Origin not allowed' }, 403);
    }
    return c.body(null, 204);
  }

  await next();
};
