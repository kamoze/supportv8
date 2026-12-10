/**
 * Support's database side of Sophia's phone calls (migration 017). The workspace comes from one narrow lookup
 * (supportv8.voice_call_workspace: this installation's own Runtime workspace in the job's tenant); every other statement
 * runs in that workspace's row-level-security scope. Effects are once per (call, turn key) and the record once per call.
 */
import { randomUUID } from 'node:crypto';
import { pgClient, type DatabaseSession, type PostgresClient } from '@/lib/db/pg-client';
import type { CallTicket, CallWorkspace, RecordInput, VoiceCallStore } from './capabilities';

const SPEAKER = { caller: { sender: 'customer', name: 'Caller' }, employee: { sender: 'ai_employee', name: 'Sophia' } } as const;
/** A ticket the call may add a note to (it looked it up or opened it), and one it may attach the record to (opened or noted). */
const NOTE_ACTIONS = ['ticket_lookup', 'ticket_open', 'ticket_note'];
const RECORD_ACTIONS = ['ticket_open', 'ticket_note'];

type IssueRow = { id: string; external_id: string; source_status: string; summary: string };
const ticketOf = (row: IssueRow): CallTicket => ({ reference: row.external_id, status: row.source_status, subject: row.summary });
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function issueByReference(db: DatabaseSession, tenantId: string, reference: string, lock = false): Promise<IssueRow | null> {
  const rows = await db.query<IssueRow>(`SELECT id, external_id, source_status, summary FROM supportv8.issues
    WHERE tenant_id = $1 AND (external_id = $2 OR id = $2) LIMIT 2${lock ? ' FOR UPDATE' : ''}`, [tenantId, reference]);
  return rows.length === 1 ? rows[0]! : null;
}

async function lockTurn(db: DatabaseSession, tenantId: string, callId: string, turnKey: string) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1 || ':voice-call:' || $2 || ':' || $3, 0))`, [tenantId, callId, turnKey]);
}

async function priorTurn(db: DatabaseSession, tenantId: string, callId: string, turnKey: string): Promise<IssueRow | null> {
  const rows = await db.query<IssueRow>(`SELECT i.id, i.external_id, i.source_status, i.summary FROM supportv8.voice_call_turns t
    JOIN supportv8.issues i ON i.tenant_id = t.tenant_id AND i.id = t.issue_id
    WHERE t.tenant_id = $1 AND t.call_id = $2 AND t.turn_key = $3`, [tenantId, callId, turnKey]);
  return rows[0] ?? null;
}

async function recordTurn(db: DatabaseSession, tenantId: string, call: { callId: string; turnKey: string }, action: string, issue: IssueRow) {
  await db.query(`INSERT INTO supportv8.voice_call_turns (tenant_id, call_id, turn_key, action, issue_id, ticket_reference)
    VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, [tenantId, call.callId, call.turnKey, action, issue.id, issue.external_id]);
}

async function callTouched(db: DatabaseSession, tenantId: string, callId: string, issueId: string, actions: readonly string[]): Promise<boolean> {
  const rows = await db.query(`SELECT 1 FROM supportv8.voice_call_turns WHERE tenant_id = $1 AND call_id = $2 AND issue_id = $3 AND action = ANY($4::text[]) LIMIT 1`,
    [tenantId, callId, issueId, actions]);
  return rows.length > 0;
}

export function createVoiceCallStore(client: PostgresClient = pgClient): VoiceCallStore {
  const scoped = <T>(ws: CallWorkspace, fn: (db: DatabaseSession) => Promise<T>) => client.withTenantSession(ws.nativeTenantId, fn);
  return {
    async workspace(installationId, registryTenantId) {
      const rows = await client.withSystemSession((db) => db.query<{ native_tenant_id: string; account_id: string }>(
        'SELECT native_tenant_id, account_id FROM supportv8.voice_call_workspace($1, $2)', [installationId, registryTenantId]));
      return rows.length === 1 ? { nativeTenantId: rows[0]!.native_tenant_id, accountId: rows[0]!.account_id } : null;
    },

    lookupTicket: (ws, call, reference) => scoped(ws, async (db) => {
      const issue = await issueByReference(db, ws.nativeTenantId, reference);
      if (!issue) return null;
      await recordTurn(db, ws.nativeTenantId, call, 'ticket_lookup', issue);
      return ticketOf(issue);
    }),

    searchHelp: (ws, query) => scoped(ws, (db) => db.query<{ title: string; summary: string }>(`SELECT title, summary FROM supportv8.knowledge_articles
      WHERE tenant_id = $1 AND status = 'active' AND (title ILIKE $2 OR summary ILIKE $2 OR content ILIKE $2)
      ORDER BY usage_count DESC, last_updated DESC LIMIT 5`, [ws.nativeTenantId, likePattern(query)])),

    openTicket: (ws, call, input) => scoped(ws, async (db) => {
      await lockTurn(db, ws.nativeTenantId, call.callId, call.turnKey);
      const prior = await priorTurn(db, ws.nativeTenantId, call.callId, call.turnKey);
      if (prior) return ticketOf(prior);
      const suffix = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();
      const id = `iss_call_${suffix.toLowerCase()}`, reference = `SV8-CALL-${suffix}`, at = new Date().toISOString();
      const [issue] = await db.query<IssueRow>(`INSERT INTO supportv8.issues (id, tenant_id, source, external_id, source_url, customer_ref, customer_name, summary,
          category, product, version, sentiment, priority, business_impact, resolution_risk_score, source_status, tags, recommended_action, timeline, messages)
        VALUES ($1, $2, 'phone', $3, $4, $5, $6, $7, 'voice_support', 'SupportV8', '1.0', 'neutral', 'normal', 'medium', 0.3, 'open',
          ARRAY['voice','phone','sophia'], 'Opened by Sophia on a phone call.',
          jsonb_build_array(jsonb_build_object('id', $8::text, 'timestamp', $9::text, 'actor', 'Sophia', 'actorType', 'ai_employee', 'action', 'Opened on a phone call')),
          jsonb_build_array(jsonb_build_object('id', $10::text, 'timestamp', $9::text, 'sender', 'customer', 'senderName', $6::text, 'content', $11::text, 'channel', 'phone')))
        RETURNING id, external_id, source_status, summary`,
        [id, ws.nativeTenantId, reference, `https://support.servicev8.com/tickets/${reference}`, `phone_call_${suffix.toLowerCase()}`, input.callerName,
          input.subject, randomUUID(), at, randomUUID(), input.description]);
      await recordTurn(db, ws.nativeTenantId, call, 'ticket_open', issue!);
      return ticketOf(issue!);
    }),

    noteTicket: (ws, call, reference, note) => scoped(ws, async (db) => {
      await lockTurn(db, ws.nativeTenantId, call.callId, call.turnKey);
      const prior = await priorTurn(db, ws.nativeTenantId, call.callId, call.turnKey);
      if (prior) return ticketOf(prior);
      const issue = await issueByReference(db, ws.nativeTenantId, reference, true);
      if (!issue) return 'not_found' as const;
      if (!(await callTouched(db, ws.nativeTenantId, call.callId, issue.id, NOTE_ACTIONS))) return 'refused' as const;
      const [updated] = await db.query<IssueRow>(`UPDATE supportv8.issues SET timeline = timeline || jsonb_build_array(jsonb_build_object('id', $3::text,
          'timestamp', now(), 'actor', 'Sophia', 'actorType', 'ai_employee', 'action', 'Note from a phone call', 'details', $4::text)), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 RETURNING id, external_id, source_status, summary`, [ws.nativeTenantId, issue.id, randomUUID(), note]);
      await recordTurn(db, ws.nativeTenantId, call, 'ticket_note', updated!);
      return ticketOf(updated!);
    }),

    attachRecord: (ws, input: RecordInput) => scoped(ws, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1 || ':voice-call-record:' || $2, 0))`, [ws.nativeTenantId, input.callId]);
      const [done] = await db.query<{ ticket_reference: string }>(`SELECT ticket_reference FROM supportv8.voice_call_records WHERE tenant_id = $1 AND call_id = $2`,
        [ws.nativeTenantId, input.callId]);
      if (done) return { ticketReference: done.ticket_reference, replayed: true };
      const issue = await issueByReference(db, ws.nativeTenantId, input.ticketReference, true);
      if (!issue || !(await callTouched(db, ws.nativeTenantId, input.callId, issue.id, RECORD_ACTIONS))) return 'refused' as const;
      const at = input.endedAt;
      const messages = input.transcript.map((t) => ({ id: randomUUID(), timestamp: at, sender: SPEAKER[t.speaker].sender, senderName: SPEAKER[t.speaker].name,
        content: t.text, channel: 'phone' }));
      await db.query(`UPDATE supportv8.issues SET messages = messages || $3::jsonb,
          timeline = timeline || jsonb_build_array(jsonb_build_object('id', $4::text, 'timestamp', now(), 'actor', 'Sophia', 'actorType', 'ai_employee',
            'action', 'Phone call summary', 'details', $5::text)), updated_at = now()
        WHERE tenant_id = $1 AND id = $2`, [ws.nativeTenantId, issue.id, JSON.stringify(messages), randomUUID(), input.summary]);
      await db.query(`INSERT INTO supportv8.voice_call_records (tenant_id, call_id, issue_id, ticket_reference) VALUES ($1, $2, $3, $4)`,
        [ws.nativeTenantId, input.callId, issue.id, issue.external_id]);
      return { ticketReference: issue.external_id, replayed: false };
    }),
  };
}
