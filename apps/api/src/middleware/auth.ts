import type { MiddlewareHandler } from 'hono';
import { sha256Hex } from '../lib/crypto';
import { parseCookie, SESSION_COOKIE_NAME } from '../lib/http';
import { parseNicheConfig, type AppVariables, type AuthSessionRow, type Env } from '../types';

export function extractSessionToken(c: {
  req: { header: (name: string) => string | undefined };
}): string | null {
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 16 && token.length <= 256) return token;
  }
  const cookieToken = parseCookie(c.req.header('Cookie'), SESSION_COOKIE_NAME);
  if (cookieToken && cookieToken.length >= 16 && cookieToken.length <= 256) {
    return cookieToken;
  }
  return null;
}

export const requireAuth: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  const rawToken = extractSessionToken(c);
  if (!rawToken) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  const tokenHash = await sha256Hex(rawToken);
  const row = await c.env.DB.prepare(
    `SELECT
       s.id AS session_id,
       u.id AS user_id,
       u.name AS user_name,
       u.email AS user_email,
       u.role AS user_role,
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
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     INNER JOIN businesses b ON b.id = s.business_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')
     LIMIT 1`,
  )
    .bind(tokenHash)
    .first<AuthSessionRow>();

  if (!row) {
    return c.json({ error: 'Invalid or expired session' }, 401);
  }

  c.set('auth', {
    sessionId: row.session_id,
    user: {
      id: row.user_id,
      name: row.user_name,
      email: row.user_email,
      role: row.user_role,
      business_id: row.business_id,
    },
    business: {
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
    },
  });

  await next();
};
