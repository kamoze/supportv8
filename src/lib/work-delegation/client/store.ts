// The app-side state that makes the client idempotent. Keep it in the app's own database, in the
// same transaction as the app's domain change where one exists.
import postgres from 'postgres';

export type AdmissionDecision =
  | { outcome: 'accepted'; destination_run_id: string; receipt: Record<string, unknown> }
  | { outcome: 'rejected'; reason_code: string };

export interface OutboundEvent {
  dispatch_id: string;
  job_id: string;
  producer_seq: number;
  event: Record<string, unknown>;
}

export interface ClientStore {
  /** Create-or-return: the first decision recorded for a dispatch wins, forever. */
  recordAdmission(dispatchId: string, jobId: string, specDigest: string, decide: () => Promise<AdmissionDecision>): Promise<{ decision: AdmissionDecision; created: boolean }>;
  getAdmission(dispatchId: string): Promise<{ decision: AdmissionDecision; jobId: string; specDigest: string } | undefined>;
  /** Allocates the next contiguous producer_seq for the dispatch and stores the event unpublished. */
  appendEvent(dispatchId: string, build: (producerSeq: number) => Record<string, unknown>): Promise<OutboundEvent>;
  unpublished(limit: number): Promise<OutboundEvent[]>;
  markPublished(dispatchId: string, producerSeq: number): Promise<void>;
  eventsFrom(dispatchId: string, fromSeq: number): Promise<OutboundEvent[]>;
  /** Returns true the first time an id is seen (origin inbox for results, and control dedupe). */
  firstSeen(kind: 'result' | 'control', id: string): Promise<boolean>;
  hasSeen(kind: 'result' | 'control', id: string): Promise<boolean>;
  /** Accepted dispatches whose run has not reported a terminal event (to resume after a restart). */
  openRuns(): Promise<{ dispatchId: string; jobId: string; specDigest: string; runId: string }[]>;
}

const TERMINAL_TYPES = ['delegation.run.succeeded', 'delegation.run.failed', 'delegation.run.cancelled'];

export class MemoryClientStore implements ClientStore {
  readonly admissions = new Map<string, { decision: AdmissionDecision; jobId: string; specDigest: string }>();
  readonly events = new Map<string, (OutboundEvent & { published: boolean })[]>();
  readonly seen = new Set<string>();
  private readonly locks = new Map<string, Promise<unknown>>();

  async recordAdmission(dispatchId: string, jobId: string, specDigest: string, decide: () => Promise<AdmissionDecision>) {
    while (this.locks.has(dispatchId)) await this.locks.get(dispatchId);
    const existing = this.admissions.get(dispatchId);
    if (existing) return { decision: existing.decision, created: false };
    const p = decide().then((decision) => { this.admissions.set(dispatchId, { decision, jobId, specDigest }); return decision; });
    this.locks.set(dispatchId, p);
    try {
      return { decision: await p, created: true };
    } finally {
      this.locks.delete(dispatchId);
    }
  }
  async getAdmission(dispatchId: string) { return this.admissions.get(dispatchId); }
  async appendEvent(dispatchId: string, build: (seq: number) => Record<string, unknown>) {
    const list = this.events.get(dispatchId) ?? [];
    const e = { dispatch_id: dispatchId, job_id: this.admissions.get(dispatchId)!.jobId, producer_seq: list.length + 1, event: {}, published: false };
    e.event = build(e.producer_seq);
    list.push(e);
    this.events.set(dispatchId, list);
    return e;
  }
  async unpublished(limit: number) {
    return [...this.events.values()].flat().filter((e) => !e.published).sort((a, b) => a.dispatch_id.localeCompare(b.dispatch_id) || a.producer_seq - b.producer_seq).slice(0, limit);
  }
  async markPublished(dispatchId: string, seq: number) {
    const e = this.events.get(dispatchId)?.find((x) => x.producer_seq === seq);
    if (e) e.published = true;
  }
  async eventsFrom(dispatchId: string, fromSeq: number) { return (this.events.get(dispatchId) ?? []).filter((e) => e.producer_seq >= fromSeq); }
  async hasSeen(kind: string, id: string) { return this.seen.has(`${kind}:${id}`); }
  async openRuns() {
    return [...this.admissions.entries()].filter(([d, a]) => a.decision.outcome === 'accepted'
      && !(this.events.get(d) ?? []).some((e) => TERMINAL_TYPES.includes(String(e.event.type))))
      .map(([d, a]) => ({ dispatchId: d, jobId: a.jobId, specDigest: a.specDigest, runId: (a.decision as { destination_run_id: string }).destination_run_id }));
  }
  async firstSeen(kind: string, id: string) {
    const k = `${kind}:${id}`;
    if (this.seen.has(k)) return false;
    this.seen.add(k);
    return true;
  }
}

export interface ClientStoreLayout {
  /** Postgres schema for the client tables (e.g. 'tasks'); default: the connection's search_path. */
  schema?: string;
  /**
   * Multi-tenant apps with forced RLS: the settings that carry the current tenant (e.g.
   * ['app.current_tenant_id', 'app.tenant_id']). Each store transaction sets them to its tenant,
   * and the DDL adds a forced tenant-isolation policy on every client table.
   */
  tenantSettings?: readonly string[];
}

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
const SETTING = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;

function checkLayout(o: ClientStoreLayout): void {
  if (o.schema !== undefined && !IDENT.test(o.schema)) throw new Error(`invalid schema name ${o.schema}`);
  for (const k of o.tenantSettings ?? []) if (!SETTING.test(k)) throw new Error(`invalid tenant setting ${k}`);
}

/** DDL for the client tables. Single-tenant apps can use CLIENT_STORE_DDL; multi-tenant apps pass a layout. */
export function clientStoreDdl(o: ClientStoreLayout = {}): string {
  checkLayout(o);
  const t = (name: string) => (o.schema ? `${o.schema}.${name}` : name);
  const tables = ['wd_admissions', 'wd_outbound_events', 'wd_seen'];
  let ddl = `
CREATE TABLE IF NOT EXISTS ${t('wd_admissions')} (
  tenant_id    text NOT NULL DEFAULT '',
  dispatch_id  text NOT NULL,
  job_id       text NOT NULL,
  spec_digest  text NOT NULL,
  decision     jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, dispatch_id)
);
CREATE TABLE IF NOT EXISTS ${t('wd_outbound_events')} (
  tenant_id    text NOT NULL DEFAULT '',
  dispatch_id  text NOT NULL,
  producer_seq integer NOT NULL,
  event        jsonb NOT NULL,
  published_at timestamptz,
  PRIMARY KEY (tenant_id, dispatch_id, producer_seq),
  FOREIGN KEY (tenant_id, dispatch_id) REFERENCES ${t('wd_admissions')} (tenant_id, dispatch_id)
);
CREATE INDEX IF NOT EXISTS wd_outbound_unpublished ON ${t('wd_outbound_events')} (tenant_id, dispatch_id, producer_seq) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS ${t('wd_seen')} (
  tenant_id text NOT NULL DEFAULT '',
  kind      text NOT NULL,
  id        text NOT NULL,
  seen_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, id)
);`;
  if (o.tenantSettings?.length) {
    const current = `COALESCE(${o.tenantSettings.map((k) => `NULLIF(current_setting('${k}', true), '')`).join(', ')})`;
    for (const name of tables) {
      ddl += `
ALTER TABLE ${t(name)} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${t(name)} FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE ${o.schema ? `schemaname = '${o.schema}' AND ` : ''}tablename = '${name}' AND policyname = '${name}_tenant_isolation') THEN
    CREATE POLICY ${name}_tenant_isolation ON ${t(name)} USING (tenant_id = ${current}) WITH CHECK (tenant_id = ${current});
  END IF;
END $$;`;
    }
  }
  return ddl;
}

export const CLIENT_STORE_DDL = clientStoreDdl();

/**
 * Postgres store. Admission decisions are serialized per dispatch with an advisory lock. Every
 * statement is scoped to one tenant ('' for single-tenant apps); multi-tenant apps create one store
 * per tenant with the same layout they used for the DDL.
 */
export class PostgresClientStore implements ClientStore {
  private readonly tenant: string;
  private readonly name: (table: string) => string;
  constructor(private readonly sql: postgres.Sql, private readonly o: ClientStoreLayout & { tenantId?: string } = {}) {
    checkLayout(o);
    this.tenant = o.tenantId ?? '';
    if (o.tenantSettings?.length && !this.tenant) throw new Error('tenantId is required with tenantSettings');
    this.name = (table) => (o.schema ? `${o.schema}.${table}` : table);
  }

  async migrate(): Promise<void> {
    await this.sql.unsafe(clientStoreDdl(this.o));
  }

  private tx<T>(fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
    return this.sql.begin(async (tx) => {
      for (const k of this.o.tenantSettings ?? []) await tx`SELECT set_config(${k}, ${this.tenant}, true)`;
      return fn(tx);
    }) as Promise<T>;
  }

  async recordAdmission(dispatchId: string, jobId: string, specDigest: string, decide: () => Promise<AdmissionDecision>) {
    const A = this.name('wd_admissions');
    return this.tx(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`wd_admission:${this.tenant}:${dispatchId}`}))`;
      const [row] = await tx`SELECT decision FROM ${tx(A)} WHERE tenant_id = ${this.tenant} AND dispatch_id = ${dispatchId}`;
      if (row) return { decision: row.decision as AdmissionDecision, created: false };
      const decision = await decide();
      await tx`INSERT INTO ${tx(A)} (tenant_id, dispatch_id, job_id, spec_digest, decision)
        VALUES (${this.tenant}, ${dispatchId}, ${jobId}, ${specDigest}, ${tx.json(decision as never)})`;
      return { decision, created: true };
    });
  }
  async getAdmission(dispatchId: string) {
    const [r] = await this.tx((tx) => tx`SELECT decision, job_id, spec_digest FROM ${tx(this.name('wd_admissions'))}
      WHERE tenant_id = ${this.tenant} AND dispatch_id = ${dispatchId}`);
    return r ? { decision: r.decision as AdmissionDecision, jobId: r.job_id, specDigest: r.spec_digest } : undefined;
  }
  async appendEvent(dispatchId: string, build: (seq: number) => Record<string, unknown>) {
    const A = this.name('wd_admissions');
    const E = this.name('wd_outbound_events');
    return this.tx(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`wd_events:${this.tenant}:${dispatchId}`}))`;
      const [m] = await tx`SELECT COALESCE(MAX(producer_seq), 0) AS m,
          (SELECT job_id FROM ${tx(A)} WHERE tenant_id = ${this.tenant} AND dispatch_id = ${dispatchId}) AS job_id
        FROM ${tx(E)} WHERE tenant_id = ${this.tenant} AND dispatch_id = ${dispatchId}`;
      const seq = Number(m!.m) + 1;
      const event = build(seq);
      await tx`INSERT INTO ${tx(E)} (tenant_id, dispatch_id, producer_seq, event) VALUES (${this.tenant}, ${dispatchId}, ${seq}, ${tx.json(event as never)})`;
      return { dispatch_id: dispatchId, job_id: m!.job_id as string, producer_seq: seq, event };
    });
  }
  async unpublished(limit: number) {
    const rows = await this.tx((tx) => tx`SELECT e.dispatch_id, a.job_id, e.producer_seq, e.event FROM ${tx(this.name('wd_outbound_events'))} e
      JOIN ${tx(this.name('wd_admissions'))} a ON a.tenant_id = e.tenant_id AND a.dispatch_id = e.dispatch_id
      WHERE e.tenant_id = ${this.tenant} AND e.published_at IS NULL ORDER BY e.dispatch_id, e.producer_seq LIMIT ${limit}`);
    return rows.map((r) => ({ dispatch_id: r.dispatch_id, job_id: r.job_id, producer_seq: r.producer_seq, event: r.event }));
  }
  async markPublished(dispatchId: string, seq: number) {
    await this.tx((tx) => tx`UPDATE ${tx(this.name('wd_outbound_events'))} SET published_at = now()
      WHERE tenant_id = ${this.tenant} AND dispatch_id = ${dispatchId} AND producer_seq = ${seq}`);
  }
  async eventsFrom(dispatchId: string, fromSeq: number) {
    const rows = await this.tx((tx) => tx`SELECT e.dispatch_id, a.job_id, e.producer_seq, e.event FROM ${tx(this.name('wd_outbound_events'))} e
      JOIN ${tx(this.name('wd_admissions'))} a ON a.tenant_id = e.tenant_id AND a.dispatch_id = e.dispatch_id
      WHERE e.tenant_id = ${this.tenant} AND e.dispatch_id = ${dispatchId} AND e.producer_seq >= ${fromSeq} ORDER BY e.producer_seq`);
    return rows.map((r) => ({ dispatch_id: r.dispatch_id, job_id: r.job_id, producer_seq: r.producer_seq, event: r.event }));
  }
  async openRuns() {
    const rows = await this.tx((tx) => tx`SELECT a.dispatch_id, a.job_id, a.spec_digest, a.decision->>'destination_run_id' AS run_id
      FROM ${tx(this.name('wd_admissions'))} a
      WHERE a.tenant_id = ${this.tenant} AND a.decision->>'outcome' = 'accepted' AND NOT EXISTS (SELECT 1 FROM ${tx(this.name('wd_outbound_events'))} e
        WHERE e.tenant_id = a.tenant_id AND e.dispatch_id = a.dispatch_id AND e.event->>'type' IN ${tx(TERMINAL_TYPES)})`);
    return rows.map((r) => ({ dispatchId: r.dispatch_id, jobId: r.job_id, specDigest: r.spec_digest, runId: r.run_id }));
  }
  async hasSeen(kind: 'result' | 'control', id: string) {
    return (await this.tx((tx) => tx`SELECT 1 FROM ${tx(this.name('wd_seen'))} WHERE tenant_id = ${this.tenant} AND kind = ${kind} AND id = ${id}`)).length > 0;
  }
  async firstSeen(kind: 'result' | 'control', id: string) {
    const r = await this.tx((tx) => tx`INSERT INTO ${tx(this.name('wd_seen'))} (tenant_id, kind, id) VALUES (${this.tenant}, ${kind}, ${id})
      ON CONFLICT DO NOTHING RETURNING id`);
    return r.length === 1;
  }
}
