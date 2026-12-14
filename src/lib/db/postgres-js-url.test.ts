import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { postgresJsUrl } from './postgres-js-url';

const PRISMA_URL = 'postgresql://u:p@pgbouncer.default.svc.cluster.local:6432/postgres?schema=supportv8&sslmode=disable&connect_timeout=15&connection_limit=3&pool_timeout=30';

describe('postgresJsUrl', () => {
  it('drops the Prisma-only parameters postgres.js would send to the server', () => {
    const sql = postgres(postgresJsUrl(PRISMA_URL), { prepare: false, max: 1 });
    expect(Object.keys(sql.options.connection).sort()).toEqual(['application_name']);
    expect(sql.options.connect_timeout).toBe(15);
    expect(sql.options.ssl).toBe(false);
  });

  it('keeps the host, database and credentials', () => {
    const u = new URL(postgresJsUrl(PRISMA_URL));
    expect([u.username, u.password, u.host, u.pathname]).toEqual(['u', 'p', 'pgbouncer.default.svc.cluster.local:6432', '/postgres']);
    expect(u.searchParams.get('sslmode')).toBe('disable');
  });

  it('is what Sophia and the voice-call consumer pass to postgres.js', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['src/lib/sophia-messaging/start.ts', 'src/lib/voice-calls/consumer.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src).toContain('postgres(postgresJsUrl(c.databaseUrl),');
      expect(src).not.toMatch(/postgres\(c\.databaseUrl/);
    }
  });
});
