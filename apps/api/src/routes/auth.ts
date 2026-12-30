import { Hono } from 'hono';
import type { AuthSessionResponse, BusinessSummary, T1Country, UserRole } from '@crm/shared';
import { generateToken, sha256Hex, verifyPassword } from '../lib/crypto';
import {
  buildSessionCookie,
  clearSessionCookie,
  isHttpsRequest,
  isValidEmail,
  SESSION_TTL_SECONDS,
} from '../lib/http';
import { extractSessionToken, requireAuth } from '../middleware/auth';
import { parseNicheConfig, type AppVariables, type Env } from '../types';

interface LoginUserRow {
  user_id: string;
  user_name: string;
  user_email: string;
  user_role: UserRole;
  password_hash: string;
  business_id: string;
  business_slug: string;
  business_name: string;
  business_niche: string;
  business_country: T1Country;
  business_timezone: string;
  business_currency: string;
  google_place_id: string | null;
  booking_url: string | null;
  niche_config: string;
}

// Constant dummy hash (100k PBKDF2 iterations) so unknown emails take identical verification time.
const DUMMY_PASSWORD_HASH =
  'pbkdf2_sha256$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000';

// Lightweight per-isolate rate limiter (IP + target email) to blunt brute-force bursts at zero D1 cost.
const LOGIN_WINDOW_MS = 60_000;
const MAX_LOGIN_ATTEMPTS = 15;
const attemptMap = new Map<string, { count: number; resetAt: number }>();

function pruneExpiredAttempts(now: number): void {
  if (attemptMap.size < 200) return;
  for (const [k, v] of attemptMap.entries()) {
    if (v.resetAt <= now) attemptMap.delete(k);
  }
}

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  pruneExpiredAttempts(now);
  const entry = attemptMap.get(key);
  if (!entry || entry.resetAt <= now) {
    attemptMap.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

export function resetLoginRateLimitForTests(): void {
  attemptMap.clear();
}

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

authRoutes.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});

authRoutes.post('/login', async (c) => {
  const ip =
    c.req.header('CF-Connecting-IP') ??
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'local';
  if (!checkRateLimit(`ip:${ip}`)) {
    return c.json({ error: 'Too many login attempts. Please wait a minute.' }, 429);
  }

  let body: { email?: unknown; password?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !isValidEmail(email)) {
    return c.json({ error: 'Valid email is required' }, 400);
  }
  if (!checkRateLimit(`email:${email}`)) {
    return c.json({ error: 'Too many login attempts. Please wait a minute.' }, 429);
  }
  if (!password || password.length > 128) {
    return c.json({ error: 'Invalid email or password' }, 401);
  }

  const row = await c.env.DB.prepare(
    `SELECT
       u.id AS user_id,
       u.name AS user_name,
       u.email AS user_email,
       u.role AS user_role,
       u.password_hash,
       b.id AS business_id,
       b.slug AS business_slug,
       b.name AS business_name,
       b.niche AS business_niche,
       b.country AS business_country,
       b.timezone AS business_timezone,
       b.currency AS business_currency,
       b.google_place_id,
       b.booking_url,
       b.niche_config
     FROM users u
     INNER JOIN businesses b ON b.id = u.business_id
     WHERE u.email = ?
     LIMIT 1`,
  )
    .bind(email)
    .first<LoginUserRow>();

  const hashToVerify = row ? row.password_hash : DUMMY_PASSWORD_HASH;
  const valid = await verifyPassword(password, hashToVerify);
  if (!row || !valid) {
    return c.json({ error: 'Invalid email or password' }, 401);
  }

  const rawToken = generateToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const sessionId = `ses_${generateToken(12)}`;
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');

  // Clean expired sessions for this user opportunistically and insert new session.
  await c.env.DB.prepare(
    `DELETE FROM sessions WHERE user_id = ? AND expires_at <= datetime('now')`,
  )
    .bind(row.user_id)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, business_id, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(sessionId, row.user_id, row.business_id, tokenHash, expiresAt)
    .run();

  const isSecure = isHttpsRequest(c.req.url, c.req.header('X-Forwarded-Proto'));
  const origin = c.req.header('Origin');
  const reqOrigin = new URL(c.req.url).origin;
  const isCrossOrigin = Boolean(origin && origin !== reqOrigin);
  c.header('Set-Cookie', buildSessionCookie(rawToken, isSecure, isCrossOrigin));

  const business: BusinessSummary = {
    id: row.business_id,
    slug: row.business_slug,
    name: row.business_name,
    niche: row.business_niche,
    country: row.business_country,
    timezone: row.business_timezone,
    currency: row.business_currency,
    google_place_id: row.google_place_id,
    booking_url: row.booking_url,
    niche_config: parseNicheConfig(row.niche_config),
  };

  const cookieOnly = c.req.header('X-Auth-Mode') === 'cookie';
  const payload: AuthSessionResponse = {
    ...(cookieOnly ? {} : { token: rawToken }),
    user: {
      id: row.user_id,
      name: row.user_name,
      email: row.user_email,
      role: row.user_role,
      business_id: row.business_id,
    },
    business,
  };

  return c.json(payload, 200);
});

authRoutes.post('/logout', async (c) => {
  const rawToken = extractSessionToken(c);
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    await c.env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }
  const isSecure = isHttpsRequest(c.req.url, c.req.header('X-Forwarded-Proto'));
  const origin = c.req.header('Origin');
  const reqOrigin = new URL(c.req.url).origin;
  const isCrossOrigin = Boolean(origin && origin !== reqOrigin);
  c.header('Set-Cookie', clearSessionCookie(isSecure, isCrossOrigin));
  return c.json({ ok: true }, 200);
});

authRoutes.get('/me', requireAuth, (c) => {
  const auth = c.get('auth');
  const payload: AuthSessionResponse = {
    user: auth.user,
    business: auth.business,
  };
  return c.json(payload, 200);
});
