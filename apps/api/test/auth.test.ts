import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { constantTimeEqual, hashPassword, verifyPassword } from '../src/lib/crypto';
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
    batch: async () => [],
    exec: async (sql: string) => {
      sqlite.exec(sql);
      return { count: 0, duration: 0 };
    },
  } as unknown as D1Database;
}

describe('Phase 1 API — Foundation, D1 Schema & Dual Auth', () => {
  let sqlite: SqliteDb;
  let env: Env;

  beforeEach(() => {
    resetLoginRateLimitForTests();
    sqlite = new DatabaseSync(':memory:');
    const initSql = readFileSync(resolve(testDir, '../migrations/0001_init.sql'), 'utf8');
    const seedSql = readFileSync(resolve(testDir, '../migrations/0002_seed.sql'), 'utf8');
    sqlite.exec(initSql);
    sqlite.exec(seedSql);

    env = {
      DB: createD1Adapter(sqlite),
      APP_ENV: 'test',
      ALLOWED_ORIGINS: 'http://localhost:5173,tauri://localhost,capacitor://localhost',
    };
  });

  it('hashes and verifies PBKDF2 passwords with constant-time compare', async () => {
    const hash = await hashPassword('MyGarageSecret!99');
    expect(hash.startsWith('pbkdf2_sha256$100000$')).toBe(true);
    expect(await verifyPassword('MyGarageSecret!99', hash)).toBe(true);
    expect(await verifyPassword('WrongPass', hash)).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
  });

  it('returns healthy DB check and security headers on GET /api/health', async () => {
    const res = await app.request('/api/health', { method: 'GET' }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; db_ok: boolean; service: string };
    expect(body.ok).toBe(true);
    expect(body.db_ok).toBe(true);
    expect(body.service).toBe('auto-detailing-crm-api');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('logs in seeded owner, issues HttpOnly cookie + Bearer token, and fetches /api/auth/me', async () => {
    const loginRes = await app.request(
      'https://api.example.com/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
        body: JSON.stringify({ email: 'OWNER@apexdetail.demo', password: 'DemoOwner!2026' }),
      },
      env,
    );
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get('Cache-Control')).toBe('no-store');
    expect(loginRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    const setCookie = loginRes.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('crm_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');

    const loginBody = (await loginRes.json()) as {
      token: string;
      user: { email: string; role: string };
      business: { name: string; niche_config: { bay_stages: unknown[] } };
    };
    expect(loginBody.token.length).toBeGreaterThan(20);
    expect(loginBody.user.email).toBe('owner@apexdetail.demo');
    expect(loginBody.business.name).toBe('Apex Precision Detailing');
    expect(loginBody.business.niche_config.bay_stages.length).toBe(7);

    // Bearer auth works (Mobile / Desktop wrappers)
    const meBearer = await app.request(
      'https://api.example.com/api/auth/me',
      { headers: { Authorization: `Bearer ${loginBody.token}` } },
      env,
    );
    expect(meBearer.status).toBe(200);

    // Cookie auth works (Web / PWA)
    const cookiePair = setCookie.split(';')[0];
    const meCookie = await app.request(
      'https://api.example.com/api/auth/me',
      { headers: { Cookie: cookiePair } },
      env,
    );
    expect(meCookie.status).toBe(200);
  });

  it('rejects wrong password, unknown email, oversized password, and unauthenticated /me', async () => {
    const noAuth = await app.request('/api/auth/me', { method: 'GET' }, env);
    expect(noAuth.status).toBe(401);

    const wrongPw = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'WrongPassword123' }),
      },
      env,
    );
    expect(wrongPw.status).toBe(401);

    const unknownUser = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@apexdetail.demo', password: 'WrongPassword123' }),
      },
      env,
    );
    expect(unknownUser.status).toBe(401);
    expect(await wrongPw.json()).toEqual(await unknownUser.json());

    const longPw = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'x'.repeat(200) }),
      },
      env,
    );
    expect(longPw.status).toBe(401);
  });

  it('rejects expired sessions and invalidates session on logout', async () => {
    const loginRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'tech@apexdetail.demo', password: 'DemoTech!2026' }),
      },
      env,
    );
    const { token } = (await loginRes.json()) as { token: string };

    // Logout revokes token in D1
    const logoutRes = await app.request(
      '/api/auth/logout',
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
      env,
    );
    expect(logoutRes.status).toBe(200);

    const afterLogout = await app.request(
      '/api/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env,
    );
    expect(afterLogout.status).toBe(401);

    // Expired session row rejected
    const login2 = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'tech@apexdetail.demo', password: 'DemoTech!2026' }),
      },
      env,
    );
    const { token: token2 } = (await login2.json()) as { token: string };
    sqlite.exec(`UPDATE sessions SET expires_at = datetime('now', '-1 hour')`);
    const expiredRes = await app.request(
      '/api/auth/me',
      { headers: { Authorization: `Bearer ${token2}` } },
      env,
    );
    expect(expiredRes.status).toBe(401);
  });

  it('blocks disallowed CORS preflight origins', async () => {
    const res = await app.request(
      '/api/auth/login',
      {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example.com' },
      },
      env,
    );
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('omits raw token in JSON body when X-Auth-Mode: cookie is sent', async () => {
    const res = await app.request(
      'https://api.example.com/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'cookie' },
        body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'DemoOwner!2026' }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token?: string; user: { email: string } };
    expect(body.token).toBeUndefined();
    expect(body.user.email).toBe('owner@apexdetail.demo');
    expect(res.headers.get('Set-Cookie')).toContain('HttpOnly');
  });

  it('throttles repeated brute-force login attempts with 429', async () => {
    for (let i = 0; i < 15; i++) {
      const res = await app.request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
          body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'WrongPassword' }),
        },
        env,
      );
      expect(res.status).toBe(401);
    }
    const throttled = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
        body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'DemoOwner!2026' }),
      },
      env,
    );
    expect(throttled.status).toBe(429);
  });
});
