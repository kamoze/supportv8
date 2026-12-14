/**
 * DATABASE_URL is written for Prisma (`?schema=…&connection_limit=…&pool_timeout=…`). postgres.js sends every query
 * parameter it does not know to the server as a startup setting, and PostgreSQL/PgBouncer refuse those, so every
 * connection fails (Sophia's answer-job lease, 2026-12-14). Strip the Prisma-only parameters before handing the URL
 * to postgres.js. `sslmode` and `connect_timeout` are kept: postgres.js understands both.
 */
const PRISMA_ONLY_PARAMS = ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout'] as const;

export function postgresJsUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  for (const name of PRISMA_ONLY_PARAMS) url.searchParams.delete(name);
  return url.toString();
}
