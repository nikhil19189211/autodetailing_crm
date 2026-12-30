import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { resetLoginRateLimitForTests } from '../src/routes/auth';
import type { Env } from '../src/types';

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => SqliteDb };
const testDir = dirname(fileURLToPath(import.meta.url));

function createD1Adapter(sqlite: SqliteDb): D1Database {
  const makePrepared = (sql: string, params: unknown[] = []) => ({
    bind: (...bound: unknown[]) => makePrepared(sql, bound),
    first: async <T = Record<string, unknown>>() => {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(params as [])) as T | undefined;
      return row ?? null;
    },
    all: async <T = Record<string, unknown>>() => {
      const stmt = sqlite.prepare(sql);
      const results = stmt.all(...(params as [])) as T[];
      return { results, success: true, meta: {} } as D1Result<T>;
    },
    run: async () => {
      const stmt = sqlite.prepare(sql);
      const res = stmt.run(...(params as []));
      return {
        results: [],
        success: true,
        meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) },
      } as D1Result<never>;
    },
    raw: async () => [],
  });

  return {
    prepare: (sql: string) => makePrepared(sql),
    dump: async () => new ArrayBuffer(0),
    batch: async (stmts: D1PreparedStatement[]) => {
      const results: D1Result[] = [];
      for (const s of stmts) {
        results.push(await s.run());
      }
      return results;
    },
    exec: async (sql: string) => {
      sqlite.exec(sql);
      return { count: 0, duration: 0 };
    },
  } as unknown as D1Database;
}

// Minimal valid RIFF...WEBP header bytes
const VALID_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

describe('Phase 3 API — Photo Uploads, Issue Approvals & Synced Invoices', () => {
  let sqlite: SqliteDb;
  let env: Env;
  let ownerToken: string;

  beforeEach(async () => {
    resetLoginRateLimitForTests();
    sqlite = new DatabaseSync(':memory:');
    for (const file of ['0001_init.sql', '0002_seed.sql', '0003_media.sql']) {
      sqlite.exec(readFileSync(resolve(testDir, `../migrations/${file}`), 'utf8'));
    }

    env = {
      DB: createD1Adapter(sqlite),
      APP_ENV: 'test',
      ALLOWED_ORIGINS: 'http://localhost:5173',
    };

    const loginRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'DemoOwner!2026' }),
      },
      env,
    );
    ownerToken = ((await loginRes.json()) as { token: string }).token;
  });

  it('uploads WebP photo, serves it safely, and rejects spoofed or oversized files', async () => {
    const okUpload = await app.request(
      '/api/uploads/photo',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'image/webp' },
        body: VALID_WEBP_BYTES,
      },
      env,
    );
    expect(okUpload.status).toBe(201);
    const { photo_url } = (await okUpload.json()) as { photo_url: string };
    expect(photo_url.startsWith('/api/public/media/med_')).toBe(true);

    const mediaRes = await app.request(photo_url, {}, env);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers.get('Content-Type')).toBe('image/webp');
    expect(mediaRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const spoofRes = await app.request(
      '/api/uploads/photo',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'image/webp' },
        body: new TextEncoder().encode('<script>alert(1)</script>'),
      },
      env,
    );
    expect(spoofRes.status).toBe(400);

    const oversized = new Uint8Array(501 * 1024);
    oversized.set(VALID_WEBP_BYTES);
    const bigRes = await app.request(
      '/api/uploads/photo',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'image/webp' },
        body: oversized,
      },
      env,
    );
    expect(bigRes.status).toBe(413);
  });

  it('creates photo issue, handles idempotent customer approval, and updates invoice total', async () => {
    const badPhotoIssue = await app.request(
      '/api/jobs/job_01/issues',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'XSS test',
          description: 'Bad url',
          photo_url: 'javascript:alert(1)',
          amount_cents: 5000,
        }),
      },
      env,
    );
    expect(badPhotoIssue.status).toBe(400);

    const createIssue = await app.request(
      '/api/jobs/job_01/issues',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Rim Curb Rash Repair',
          description: 'Front right wheel has deep curb scuff.',
          photo_url: '/api/public/media/med_demo123456',
          amount_cents: 18000,
          requires_approval: true,
        }),
      },
      env,
    );
    expect(createIssue.status).toBe(201);
    const detailAfterIssue = (await createIssue.json()) as {
      issues: { id: string; status: string }[];
      invoice: { total_cents: number };
    };
    const issueId = detailAfterIssue.issues[0].id;
    expect(detailAfterIssue.issues[0].status).toBe('pending');
    expect(detailAfterIssue.invoice.total_cents).toBe(149900);

    // Customer approves on public tracker
    const approveRes = await app.request(
      `/api/public/track/trk_9f8a7b6c5d4e3f2a1b0c9d8e/issues/${issueId}/decide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approved', customer_note: 'Yes please fix it' }),
      },
      env,
    );
    expect(approveRes.status).toBe(200);

    // Double-tap replay is blocked with 409 and never double-charges
    const replayRes = await app.request(
      `/api/public/track/trk_9f8a7b6c5d4e3f2a1b0c9d8e/issues/${issueId}/decide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approved' }),
      },
      env,
    );
    expect(replayRes.status).toBe(409);

    const jobAfterApprove = await app.request(
      '/api/jobs/job_01',
      { headers: { Authorization: `Bearer ${ownerToken}` } },
      env,
    );
    const approvedDetail = (await jobAfterApprove.json()) as {
      invoice: { total_cents: number; items: { description: string }[] };
    };
    expect(approvedDetail.invoice.total_cents).toBe(167900); // 149900 + 18000
    expect(approvedDetail.invoice.items.length).toBe(2);

    // Second issue declined does NOT change invoice total
    const secondIssue = await app.request(
      '/api/jobs/job_01/issues',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Headlight Polish',
          description: 'Minor haze on driver headlight.',
          amount_cents: 9500,
          requires_approval: true,
        }),
      },
      env,
    );
    const secondId = ((await secondIssue.json()) as { issues: { id: string }[] }).issues[0].id;
    const declineRes = await app.request(
      `/api/public/track/trk_9f8a7b6c5d4e3f2a1b0c9d8e/issues/${secondId}/decide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'declined', customer_note: 'Leave as is' }),
      },
      env,
    );
    expect(declineRes.status).toBe(200);
    const afterDecline = await app.request(
      '/api/jobs/job_01',
      { headers: { Authorization: `Bearer ${ownerToken}` } },
      env,
    );
    const declinedDetail = (await afterDecline.json()) as { invoice: { total_cents: number } };
    expect(declinedDetail.invoice.total_cents).toBe(167900);
  });

  it('edits invoice line items, recalculates totals server-side, and sends receipt', async () => {
    const putRes = await app.request(
      '/api/jobs/job_02/invoice',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { description: 'Full Detail', amount_cents: 34900 },
            { description: 'Engine Bay Clean', amount_cents: 7500 },
          ],
          discount_cents: 2400,
          tax_cents: 3200,
          payment_status: 'paid_card',
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);
    const invBody = (await putRes.json()) as {
      invoice: { subtotal_cents: number; total_cents: number; payment_status: string; paid_at: string };
    };
    expect(invBody.invoice.subtotal_cents).toBe(42400);
    expect(invBody.invoice.total_cents).toBe(43200); // 42400 - 2400 + 3200
    expect(invBody.invoice.payment_status).toBe('paid_card');
    expect(invBody.invoice.paid_at).toBeTruthy();

    const sendRes = await app.request(
      '/api/jobs/job_02/invoice/send',
      { method: 'POST', headers: { Authorization: `Bearer ${ownerToken}` } },
      env,
    );
    expect(sendRes.status).toBe(200);
    const sentBody = (await sendRes.json()) as {
      invoice: { sent_at: string | null };
      events: { title: string }[];
    };
    expect(sentBody.invoice.sent_at).toBeTruthy();
    expect(sentBody.events[0].title).toBe('Invoice Sent');
  });
});
