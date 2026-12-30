import { Hono } from 'hono';
import type { HealthResponse } from '@crm/shared';
import { broadcastSyncEvent, ShopSyncRoom } from './durable/ShopSyncRoom';
import { processAutomationQueue } from './lib/automations';
import { sha256Hex } from './lib/crypto';
import {
  corsMiddleware,
  parseAllowedOrigins,
  parseCookie,
  securityHeadersMiddleware,
  SESSION_COOKIE_NAME,
} from './lib/http';
import { escapeHtml } from './lib/notifications';
import { authRoutes } from './routes/auth';
import { automationRoutes } from './routes/automations';
import { businessRoutes } from './routes/business';
import { jobRoutes } from './routes/jobs';
import { publicRoutes } from './routes/public';
import { uploadRoutes } from './routes/uploads';
import type { AppVariables, Env } from './types';

export { ShopSyncRoom };

export const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.use('*', securityHeadersMiddleware);
app.use('/api/*', corsMiddleware);

app.get('/api/health', async (c) => {
  const started = Date.now();
  let dbOk = false;
  try {
    const row = await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    dbOk = row?.ok === 1;
  } catch {
    dbOk = false;
  }
  const payload: HealthResponse = {
    ok: dbOk,
    service: 'auto-detailing-crm-api',
    db_ok: dbOk,
    latency_ms: Date.now() - started,
    timestamp: new Date().toISOString(),
  };
  return c.json(payload, dbOk ? 200 : 503);
});

app.get('/api/sync', async (c) => {
  if (c.req.header('Upgrade') !== 'websocket') {
    return c.json({ error: 'WebSocket upgrade required' }, 426);
  }
  const origin = c.req.header('Origin');
  if (origin) {
    const allowed = parseAllowedOrigins(c.env.ALLOWED_ORIGINS);
    const reqOrigin = new URL(c.req.url).origin;
    if (origin !== reqOrigin && !allowed.has(origin)) {
      return c.json({ error: 'WebSocket origin not allowed' }, 403);
    }
  }
  if (!c.env.SYNC_ROOM) {
    return c.json({ error: 'Real-time sync unavailable' }, 503);
  }

  const publicToken = c.req.query('token');
  if (publicToken && publicToken.length >= 16) {
    const jobRow = await c.env.DB.prepare(
      `SELECT business_id, public_token FROM jobs WHERE public_token = ? LIMIT 1`,
    )
      .bind(publicToken)
      .first<{ business_id: string; public_token: string }>();
    if (!jobRow) {
      return c.json({ error: 'Invalid tracker token' }, 404);
    }
    const stub = c.env.SYNC_ROOM.get(c.env.SYNC_ROOM.idFromName(jobRow.business_id));
    const url = new URL(c.req.url);
    url.searchParams.set('scope', 'tracker');
    url.searchParams.set('public_token', jobRow.public_token);
    return stub.fetch(new Request(url.toString(), c.req.raw));
  }

  const rawSession =
    c.req.query('session') ?? parseCookie(c.req.header('Cookie'), SESSION_COOKIE_NAME);
  if (!rawSession || rawSession.length < 16) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  const tokenHash = await sha256Hex(rawSession);
  const ses = await c.env.DB.prepare(
    `SELECT business_id FROM sessions WHERE token_hash = ? AND expires_at > datetime('now') LIMIT 1`,
  )
    .bind(tokenHash)
    .first<{ business_id: string }>();
  if (!ses) {
    return c.json({ error: 'Invalid or expired session' }, 401);
  }

  const stub = c.env.SYNC_ROOM.get(c.env.SYNC_ROOM.idFromName(ses.business_id));
  const url = new URL(c.req.url);
  url.searchParams.set('scope', 'shop');
  return stub.fetch(new Request(url.toString(), c.req.raw));
});

// Direct Google Business Profile Review Redirect (no review gating, click-tracked)
app.get('/r/:reviewToken', async (c) => {
  const reviewToken = c.req.param('reviewToken');
  if (!reviewToken || reviewToken.length < 16) {
    return c.json({ error: 'Review link not found' }, 404);
  }

  const row = await c.env.DB.prepare(
    `SELECT j.id AS job_id, j.business_id, j.public_token, b.google_place_id
     FROM jobs j
     INNER JOIN businesses b ON b.id = j.business_id
     WHERE j.review_token = ? LIMIT 1`,
  )
    .bind(reviewToken)
    .first<{
      job_id: string;
      business_id: string;
      public_token: string;
      google_place_id: string | null;
    }>();

  if (!row || !row.google_place_id) {
    return c.json({ error: 'Review link not configured' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE jobs SET review_clicked_at = COALESCE(review_clicked_at, datetime('now')) WHERE id = ?`,
    ).bind(row.job_id),
    c.env.DB.prepare(
      `UPDATE automation_queue SET status = 'cancelled' WHERE job_id = ? AND workflow_type = 'review_2' AND status = 'pending'`,
    ).bind(row.job_id),
  ]);

  await broadcastSyncEvent(c.env, row.business_id, {
    type: 'job_updated',
    job_id: row.job_id,
    public_token: row.public_token,
  });

  const target = `https://search.google.com/local/writereview?placeid=${encodeURIComponent(row.google_place_id)}`;
  return c.redirect(target, 302);
});

// Idempotent T1 One-Click Unsubscribe
app.get('/unsubscribe/:unsubToken', async (c) => {
  const unsubToken = c.req.param('unsubToken');
  if (!unsubToken || unsubToken.length < 16 || unsubToken.length > 128 || !/^[A-Za-z0-9_-]+$/.test(unsubToken)) {
    return c.json({ error: 'Unsubscribe link not found' }, 404);
  }
  const contact = await c.env.DB.prepare(
    `SELECT c.id, c.name, b.name AS shop_name
     FROM contacts c
     INNER JOIN businesses b ON b.id = c.business_id
     WHERE c.unsubscribe_token = ? LIMIT 1`,
  )
    .bind(unsubToken)
    .first<{ id: string; name: string; shop_name: string }>();

  if (!contact) {
    return c.json({ error: 'Unsubscribe link not found' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE contacts SET unsubscribed = 1 WHERE id = ?`).bind(contact.id),
    c.env.DB.prepare(
      `UPDATE automation_queue SET status = 'cancelled' WHERE contact_id = ? AND status = 'pending'`,
    ).bind(contact.id),
  ]);

  if (c.req.header('Accept')?.includes('application/json')) {
    return c.json({ ok: true, unsubscribed: true }, 200);
  }

  return c.html(
    `<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:48px auto;padding:24px;text-align:center"><h2>You are unsubscribed</h2><p>${escapeHtml(contact.name)}, you will no longer receive automated marketing reminders from <strong>${escapeHtml(contact.shop_name)}</strong>.</p></body></html>`,
    200,
  );
});

app.route('/api/auth', authRoutes);
app.route('/api/business', businessRoutes);
app.route('/api/jobs', jobRoutes);
app.route('/api/uploads', uploadRoutes);
app.route('/api/automations', automationRoutes);
app.route('/api/public', publicRoutes);

app.notFound((c) => c.json({ error: 'Not found' }, 404));

app.onError((err, c) => {
  console.error('Unhandled API error:', err instanceof Error ? err.message : 'unknown');
  return c.json({ error: 'Internal server error' }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(processAutomationQueue(env, 25));
  },
};
