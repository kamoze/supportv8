/**
 * Sophia's answer jobs (migration 018, supportv8.sophia_answer_jobs): Support-owned rows keyed by the Registry tenant, under
 * forced row-level security. Every statement runs in a transaction that first sets app.current_registry_tenant_id. Same
 * leasing and fencing as TaskV8's Dexter jobs (servicev8-tasks src/integrations/agent-messaging.ts AgentMessagingAnswerJobs),
 * except that the question text is cleared once the reply is stored and when the job ends.
 */
import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';

export type AnswerJobState = 'queued' | 'working' | 'answered' | 'refused' | 'expired' | 'failed';
/** The state a job ends in once its persisted reply has been sent. */
export type AnswerReplyState = 'answered' | 'refused' | 'failed';
export type FinalState = Exclude<AnswerJobState, 'queued' | 'working'>;

/** SHA-256, lowercase hex, of the exact UTF-8 bytes of the text as received: no trim, no slice. */
export function questionDigest(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** A Sophia question to answer, as queued on receipt. */
export interface NewAnswerJob {
  tenantId: string;
  messageId: string;
  senderAddress: string;
  recipientAddress: string;
  questionText: string;
  questionDigest: string;
  receivedAt: string;
  deadlineAt: string;
}

/** A row of supportv8.sophia_answer_jobs, as stored. */
export interface AnswerJobRow {
  tenant_id: string;
  message_id: string;
  sender_address: string;
  recipient_address: string;
  /** Null once the reply is stored or the job has ended. */
  question_text: string | null;
  question_digest: string;
  state: AnswerJobState;
  attempts: number;
  lease_until: string | null;
  next_attempt_at: string | null;
  deadline_at: string;
  reason: string | null;
  answer_text: string | null;
  reply_state: AnswerReplyState | null;
  proof_expires_at: string | null;
  received_at: string;
}

/** A reply as persisted before sending: the runner resends exactly this, never a new one. */
export interface PersistedReply { text: string; state: AnswerReplyState; reason: string | null; proofExpiresAt: number | null }

export interface AnswerJobQueue {
  /** Queues a job once per (tenant, message id). False when it was already queued. */
  enqueue(job: NewAnswerJob): Promise<boolean>;
}

/** The leasing side, used by the answer runner. Every write is fenced by the attempt count the lease returned. */
export interface AnswerJobLeases {
  lease(tenantId: string, opts: { leaseMs: number; maxAttempts: number }): Promise<AnswerJobRow | undefined>;
  renew(tenantId: string, messageId: string, fence: number, leaseMs: number): Promise<boolean>;
  requeue(tenantId: string, messageId: string, fence: number, nextAttemptAt: string, reason: string): Promise<boolean>;
  finish(tenantId: string, messageId: string, fence: number, state: FinalState, reason: string | null): Promise<boolean>;
  persistReply(tenantId: string, messageId: string, fence: number, reply: { text: string; state: AnswerReplyState; reason: string | null; proofExpiresAt: number | null }): Promise<PersistedReply | undefined>;
}

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
const isoOrNull = (v: unknown) => (v === null || v === undefined ? null : iso(v));

function row(r: Record<string, any>): AnswerJobRow {
  return {
    tenant_id: r.tenant_id, message_id: r.message_id, sender_address: r.sender_address, recipient_address: r.recipient_address,
    question_text: r.question_text ?? null, question_digest: r.question_digest, state: r.state, attempts: Number(r.attempts),
    lease_until: isoOrNull(r.lease_until), next_attempt_at: isoOrNull(r.next_attempt_at), deadline_at: iso(r.deadline_at),
    reason: r.reason ?? null, answer_text: r.answer_text ?? null, reply_state: r.reply_state ?? null,
    proof_expires_at: isoOrNull(r.proof_expires_at), received_at: iso(r.received_at),
  };
}

export class SophiaAnswerJobs implements AnswerJobQueue, AnswerJobLeases {
  constructor(private readonly sql: Sql) {}

  private tx<T>(tenantId: string, fn: (tx: Sql) => Promise<T>): Promise<T> {
    return this.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.current_registry_tenant_id', ${tenantId}, true)`;
      return fn(tx as unknown as Sql);
    }) as Promise<T>;
  }

  async enqueue(job: NewAnswerJob): Promise<boolean> {
    const rows = await this.tx(job.tenantId, (tx) => tx`INSERT INTO supportv8.sophia_answer_jobs
      (tenant_id, message_id, handle, sender_address, recipient_address, question_text, question_digest, state, attempts, deadline_at, received_at)
      VALUES (${job.tenantId}, ${job.messageId}, 'sophia', ${job.senderAddress}, ${job.recipientAddress}, ${job.questionText}, ${job.questionDigest},
        'queued', 0, ${job.deadlineAt}, ${job.receivedAt})
      ON CONFLICT (tenant_id, message_id) DO NOTHING RETURNING message_id`);
    return rows.length > 0;
  }

  async lease(tenantId: string, opts: { leaseMs: number; maxAttempts: number }): Promise<AnswerJobRow | undefined> {
    const leaseMs = Math.max(1, Math.trunc(opts.leaseMs)), maxAttempts = Math.max(1, Math.trunc(opts.maxAttempts));
    return this.tx(tenantId, async (tx) => {
      // A job out of attempts can never be leased again: close it rather than leave it queued.
      await tx`UPDATE supportv8.sophia_answer_jobs
        SET state = 'failed', reason = 'attempts_exhausted', question_text = NULL, lease_until = NULL, next_attempt_at = NULL, updated_at = now()
        WHERE tenant_id = ${tenantId} AND attempts >= ${maxAttempts}
          AND (state = 'queued' OR (state = 'working' AND (lease_until IS NULL OR lease_until <= now())))`;
      const [r] = await tx`WITH next AS (
          SELECT message_id FROM supportv8.sophia_answer_jobs
          WHERE tenant_id = ${tenantId} AND attempts < ${maxAttempts}
            AND ((state = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
              OR (state = 'working' AND (lease_until IS NULL OR lease_until <= now())))
          ORDER BY received_at, message_id
          LIMIT 1
          FOR UPDATE SKIP LOCKED)
        UPDATE supportv8.sophia_answer_jobs j
        SET state = 'working', attempts = j.attempts + 1, lease_until = now() + (${leaseMs}::int * interval '1 millisecond'),
          next_attempt_at = NULL, updated_at = now()
        FROM next
        WHERE j.tenant_id = ${tenantId} AND j.message_id = next.message_id
        RETURNING j.*`;
      return r ? row(r) : undefined;
    });
  }

  async renew(tenantId: string, messageId: string, fence: number, leaseMs: number): Promise<boolean> {
    const rows = await this.tx(tenantId, (tx) => tx`UPDATE supportv8.sophia_answer_jobs
      SET lease_until = now() + (${Math.max(1, Math.trunc(leaseMs))}::int * interval '1 millisecond'), updated_at = now()
      WHERE tenant_id = ${tenantId} AND message_id = ${messageId} AND state = 'working' AND attempts = ${fence}
      RETURNING message_id`);
    return rows.length > 0;
  }

  async requeue(tenantId: string, messageId: string, fence: number, nextAttemptAt: string, reason: string): Promise<boolean> {
    const rows = await this.tx(tenantId, (tx) => tx`UPDATE supportv8.sophia_answer_jobs
      SET state = 'queued', lease_until = NULL, next_attempt_at = ${nextAttemptAt}::timestamptz,
        reason = CASE WHEN answer_text IS NULL THEN ${reason}::text ELSE reason END, updated_at = now()
      WHERE tenant_id = ${tenantId} AND message_id = ${messageId} AND state = 'working' AND attempts = ${fence}
      RETURNING message_id`);
    return rows.length > 0;
  }

  async finish(tenantId: string, messageId: string, fence: number, state: FinalState, reason: string | null): Promise<boolean> {
    const rows = await this.tx(tenantId, (tx) => tx`UPDATE supportv8.sophia_answer_jobs
      SET state = ${state}, reason = ${reason}, question_text = NULL, lease_until = NULL, next_attempt_at = NULL, updated_at = now()
      WHERE tenant_id = ${tenantId} AND message_id = ${messageId} AND state = 'working' AND attempts = ${fence}
      RETURNING message_id`);
    return rows.length > 0;
  }

  async persistReply(tenantId: string, messageId: string, fence: number, reply: { text: string; state: AnswerReplyState; reason: string | null; proofExpiresAt: number | null }): Promise<PersistedReply | undefined> {
    const proof = reply.proofExpiresAt === null ? null : new Date(reply.proofExpiresAt).toISOString();
    // Right-hand column references are the values before this update: a stored reply is never replaced.
    const [r] = await this.tx(tenantId, (tx) => tx`UPDATE supportv8.sophia_answer_jobs
      SET answer_text = COALESCE(answer_text, ${reply.text}::text),
        reply_state = COALESCE(reply_state, ${reply.state}::text),
        reason = CASE WHEN answer_text IS NULL THEN ${reply.reason}::text ELSE reason END,
        proof_expires_at = CASE WHEN answer_text IS NULL THEN ${proof}::timestamptz ELSE proof_expires_at END,
        question_text = NULL,
        updated_at = now()
      WHERE tenant_id = ${tenantId} AND message_id = ${messageId} AND state = 'working' AND attempts = ${fence}
      RETURNING answer_text, reply_state, reason, proof_expires_at`);
    if (!r || typeof r.answer_text !== 'string' || !r.reply_state) return undefined;
    return {
      text: r.answer_text, state: r.reply_state, reason: r.reason ?? null,
      proofExpiresAt: r.proof_expires_at ? new Date(r.proof_expires_at instanceof Date ? r.proof_expires_at.getTime() : String(r.proof_expires_at)).getTime() : null,
    };
  }
}
