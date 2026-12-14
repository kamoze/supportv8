/**
 * Serves `supportv8.voice_call_turn` and `supportv8.voice_call_record` from Work Delegation (pull delivery, as Registry's
 * Support 1.1.0 manifest declares): one outbound signal stream for every tenant Support is installed in, and a claim pass
 * for a tenant as soon as it has work. Support exposes no endpoint for this.
 *
 * Off unless SUPPORT_VOICE_CALLS_ENABLED is exactly "true". On, it needs:
 *   SUPPORT_WORK_DELEGATION_URL                      Work Delegation base URL
 *   SUPPORT_WORK_DELEGATION_TOKEN_URL                Keycloak token endpoint
 *   SUPPORT_WORK_DELEGATION_CLIENT_ID / _SECRET      a dedicated client (supportv8-work-delegation, audience work-delegation,
 *                                                    scope work-delegation:call), mapped to `supportv8` in WD_SERVICE_CLIENTS
 *   SUPPORT_WORK_DELEGATION_RECEIPT_PRIVATE_KEY_PEM  Ed25519 PKCS#8 key that signs Support's admission receipts
 *   DATABASE_URL                                     the worker's own database login (client tables, migration 017)
 * Anything missing or invalid: nothing starts and one reason code is logged. Never logs a secret or anything said on a call.
 */
import { importPKCS8 } from 'jose';
import postgres from 'postgres';
import { postgresJsUrl } from '../db/postgres-js-url';
import { driveFromSignals, listServiceInstallations, PostgresClientStore, WorkDelegationClient } from '@/lib/work-delegation/client';
import { voiceCallHandlers, type VoiceCallStore } from './capabilities';
import { createVoiceCallStore } from './store';

export type VoiceCallConfig = { baseUrl: string; tokenUrl: string; clientId: string; clientSecret: string; receiptKeyPem: string; databaseUrl: string };
export type VoiceCallSetting = { enabled: false } | { enabled: true; config: VoiceCallConfig } | { enabled: true; reason: string };

/** The client tables' layout: keyed by the Registry tenant of each job (migration 017). */
export const VOICE_CALL_CLIENT_LAYOUT = { schema: 'supportv8', tenantSettings: ['app.current_registry_tenant_id'] } as const;
const INSTALLATIONS_REFRESH_MS = 5 * 60_000;

export type Env = Readonly<Record<string, string | undefined>>;
export function readVoiceCallSetting(env: Env = process.env): VoiceCallSetting {
  if (env.SUPPORT_VOICE_CALLS_ENABLED !== 'true') return { enabled: false };
  const value = (key: string) => { const v = env[key]?.trim(); return v ? v : undefined; };
  const https = (raw: string | undefined) => {
    if (!raw) return undefined;
    try { const u = new URL(raw); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && !u.search && !u.hash ? raw.replace(/\/+$/, '') : undefined; }
    catch { return undefined; }
  };
  const baseUrl = https(value('SUPPORT_WORK_DELEGATION_URL')), tokenUrl = value('SUPPORT_WORK_DELEGATION_TOKEN_URL');
  const clientId = value('SUPPORT_WORK_DELEGATION_CLIENT_ID'), clientSecret = value('SUPPORT_WORK_DELEGATION_CLIENT_SECRET');
  const receiptKeyPem = value('SUPPORT_WORK_DELEGATION_RECEIPT_PRIVATE_KEY_PEM'), databaseUrl = value('DATABASE_URL');
  if (!baseUrl) return { enabled: true, reason: 'work_delegation_url_missing' };
  if (!tokenUrl || !https(tokenUrl)) return { enabled: true, reason: 'token_url_missing' };
  if (!clientId || !clientSecret) return { enabled: true, reason: 'client_missing' };
  if (!receiptKeyPem) return { enabled: true, reason: 'receipt_key_missing' };
  if (!databaseUrl) return { enabled: true, reason: 'database_missing' };
  return { enabled: true, config: { baseUrl, tokenUrl, clientId, clientSecret, receiptKeyPem, databaseUrl } };
}

/**
 * Client-credentials token, cached until 30 seconds before it expires. `scope`, when given, is requested explicitly (a
 * Keycloak optional scope is only granted when asked for); without it the request is exactly as before.
 */
export function clientCredentialsToken(input: { tokenUrl: string; clientId: string; clientSecret: string; scope?: string; fetcher?: typeof fetch; now?: () => number }): () => Promise<string> {
  const f = input.fetcher ?? fetch, now = input.now ?? Date.now;
  let cached: { token: string; until: number } | undefined, pending: Promise<string> | undefined;
  return async () => {
    if (cached && cached.until > now()) return cached.token;
    pending ??= (async () => {
      try {
        const res = await f(input.tokenUrl, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5_000),
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'client_credentials', client_id: input.clientId, client_secret: input.clientSecret,
            ...(input.scope ? { scope: input.scope } : {}) }) });
        const body = await res.json().catch(() => ({})) as { access_token?: unknown; expires_in?: unknown };
        if (!res.ok || typeof body.access_token !== 'string' || !body.access_token) throw new Error('work_delegation_token_unavailable');
        const life = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in * 1000 : 60_000;
        cached = { token: body.access_token, until: now() + Math.max(0, life - 30_000) };
        return body.access_token;
      } finally { pending = undefined; }
    })();
    return pending;
  };
}

type Log = (event: string, fields?: Record<string, string | number | boolean>) => void;
const defaultLog: Log = (event, fields = {}) => console.log(JSON.stringify({ event, component: 'voice-calls', ...fields }));

/** Starts the consumer when the switch is on and every setting is present; otherwise returns undefined and changes nothing. */
export async function startVoiceCallConsumer(input: { env?: Env; store?: VoiceCallStore; fetcher?: typeof fetch; log?: Log } = {}):
  Promise<{ stop(): Promise<void> } | undefined> {
  const log = input.log ?? defaultLog;
  const setting = readVoiceCallSetting(input.env);
  if (!setting.enabled) return undefined;
  if (!('config' in setting)) { log('voice_calls.disabled', { reason: setting.reason }); return undefined; }
  const c = setting.config;
  let receiptKey: CryptoKey;
  try { receiptKey = await importPKCS8(c.receiptKeyPem, 'EdDSA'); }
  catch { log('voice_calls.disabled', { reason: 'receipt_key_invalid' }); return undefined; }
  const token = clientCredentialsToken({ tokenUrl: c.tokenUrl, clientId: c.clientId, clientSecret: c.clientSecret, ...(input.fetcher ? { fetcher: input.fetcher } : {}) });
  // PgBouncer in transaction mode: no prepared statements. Every client-table statement sets its own tenant (forced RLS).
  const sql = postgres(postgresJsUrl(c.databaseUrl), { prepare: false, max: 4, idle_timeout: 30 });
  const store = input.store ?? createVoiceCallStore();
  const clientLog = (msg: string) => log('voice_calls.client', { message: msg.slice(0, 80) });
  const served = new Map<string, { installationId: string; client: WorkDelegationClient; handlers: ReturnType<typeof voiceCallHandlers> }>();

  const refresh = async () => {
    const items = await listServiceInstallations({ baseUrl: c.baseUrl, token, ...(input.fetcher ? { fetcher: input.fetcher } : {}) });
    const seen = new Set<string>();
    for (const { tenant_id: tenantId, installation_id: installationId } of items) {
      seen.add(tenantId);
      if (served.get(tenantId)?.installationId === installationId) continue;
      const client = new WorkDelegationClient({ baseUrl: c.baseUrl, installationId, tenantId, token, receiptKey, log: clientLog,
        store: new PostgresClientStore(sql, { ...VOICE_CALL_CLIENT_LAYOUT, tenantId }), ...(input.fetcher ? { fetcher: input.fetcher } : {}) });
      const handlers = voiceCallHandlers({ tenantId, installationId, store });
      served.set(tenantId, { installationId, client, handlers });
      await client.recover(handlers).catch(() => log('voice_calls.recover', { outcome: 'failed' }));
    }
    for (const tenantId of [...served.keys()]) if (!seen.has(tenantId)) served.delete(tenantId);
    log('voice_calls.installations', { tenants: served.size });
  };
  await refresh().catch(() => log('voice_calls.installations', { outcome: 'unavailable' }));
  const timer = setInterval(() => { void refresh().catch(() => log('voice_calls.installations', { outcome: 'unavailable' })); }, INSTALLATIONS_REFRESH_MS);
  timer.unref?.();

  const driver = driveFromSignals({
    baseUrl: c.baseUrl, token, tenants: () => served.keys(), sweepMs: 60_000, log: clientLog, ...(input.fetcher ? { fetcher: input.fetcher } : {}),
    on: {
      // A call waits on each turn (four seconds): a work signal claims at once, without a long poll.
      work: async (tenantId) => {
        if (!served.has(tenantId)) await refresh().catch(() => undefined);
        const s = served.get(tenantId);
        if (s) await s.client.consumeOnce(s.handlers, { waitSeconds: 0 });
      },
    },
  });
  log('voice_calls.started', { tenants: served.size });
  return {
    async stop() {
      clearInterval(timer);
      await driver.stop();
      await sql.end({ timeout: 5 });
    },
  };
}
