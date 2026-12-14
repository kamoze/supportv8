/**
 * Sophia's answer runner: works the queue of questions people ask Sophia from Runtime chat (supportv8.sophia_answer_jobs,
 * filled by the inbox) and replies over Agent Messaging. Pure orchestration over injected dependencies; ported from
 * TaskV8's Dexter runner (servicev8-tasks src/dexter/runner.ts, docs/agent-messaging.md item 5).
 *
 * Per job, in order, failing closed at every step:
 *   1. lease (queued past its backoff, or working with an expired lease; attempts + 1; 90 s lease; at most 5 attempts)
 *   2. past its deadline -> expired, nothing sent
 *   3. Runtime verifies who asked: rejected -> refused (unverified), nothing sent; unavailable -> retry
 *   4. the proof must be about this job (tenant, sophia, address, digest, not expired), else refused, nothing sent
 *   5. the asker's current Registry membership and Support access in this installation's workspace: none -> fixed refusal
 *   6. Sophia hired and enabled for that account and tenant: no -> fixed refusal; lookup failure -> retry
 *   7. the bounded Support intelligence context, read in the asker's workspace
 *   8. one metered model call with a fixed prompt, the data and the question; no tools; 3 tries, else fixed text
 *   9. sanitise
 *  10. persist the reply, then send it once (Idempotency-Key support-answer:<message id>); a failed send is retried on the
 *      next lease with the same persisted text, never a new one
 *
 * Logs carry event names, tenant and message ids, states, reason codes, counts and durations. Never question text, answer
 * text, rows, subjects, tokens or secrets.
 */
import { checkStaffQuestionProof, type StaffQuestionVerification } from './staff-question';
import type { AnswerJobLeases, AnswerJobRow, AnswerReplyState, FinalState, PersistedReply } from './jobs';
import { failureCause } from './hire';
import { SOPHIA_NOT_HIRED_TEXT, SOPHIA_NO_MEMBERSHIP_TEXT, SOPHIA_UNAVAILABLE_TEXT, buildSophiaMessages, sanitizeSophiaAnswer, type SophiaChatMessage } from './answer';

export const SOPHIA_LEASE_MS = 90_000;
export const SOPHIA_MAX_ATTEMPTS = 5;
export const SOPHIA_MAX_IN_FLIGHT = 2;
export const SOPHIA_MODEL_TIMEOUT_MS = 30_000;
export const SOPHIA_MODEL_TRIES = 3;
const JOBS_PER_TURN = 10;

/** Backoff before a retryable failure is tried again: 5 s, 10 s, 20 s, 40 s, then 60 s. */
export function sophiaBackoffMs(attempt: number): number {
  const n = Math.max(1, Math.trunc(attempt));
  return Math.min(60_000, 5_000 * 2 ** (n - 1));
}

/** Who asked, as Support sees them now: the verified member's current access in this installation's workspace. */
export interface SophiaAsker {
  /** The Registry tenant (the Agent Messaging tenant). */
  tenantId: string;
  accountId: string;
  subject: string;
  /** Support's native workspace id for this installation. */
  workspaceId: string;
  /** The workspace's tenant domain. */
  domain: string;
  capability: 'support:read' | 'support:manage';
}

export interface SophiaLogFields {
  tenantId?: string;
  messageId?: string;
  state?: string;
  reason?: string | null;
  /** Why a lookup failed (a Registry status code or a known error code), never free text. */
  cause?: string;
  attempt?: number;
  tries?: number;
  durationMs?: number;
  issues?: number;
  problems?: number;
  trends?: number;
}

export type SophiaCompletion = { content: string } | { budgetExhausted: true };

export interface SophiaRunnerDeps {
  jobs: AnswerJobLeases;
  /** Runtime's staff-question verify. */
  verify(input: { tenantId: string; messageId: string }): Promise<StaffQuestionVerification>;
  /** The asker's current access, or null when not a current member with Support access there. Throws when a lookup fails. */
  resolveAsker(input: { tenantId: string; accountId: string; subject: string; installationId: string }): Promise<SophiaAsker | null>;
  /** Sophia's active hire for this account and tenant, or null when she is not hired and enabled. Throws when a lookup fails. */
  findHire(asker: SophiaAsker): Promise<{ instanceId: string } | null>;
  /** The bounded intelligence context for this asker's workspace. Throws when it cannot be read. */
  context(asker: SophiaAsker, questionText: string): Promise<{ prompt: string; issues: number; problems: number; trends: number }>;
  /** The metered model call (no tools). Throws or rejects when no completion came back. */
  complete(asker: SophiaAsker, input: { instanceId: string; messages: SophiaChatMessage[] }): Promise<SophiaCompletion>;
  /** The Agent Messaging answer send; a replay or idempotency conflict resolves, anything else throws. */
  send(input: { tenantId: string; messageId: string; from: string; to: string; text: string }): Promise<unknown>;
  now?: () => number;
  log?: (event: string, fields: SophiaLogFields) => void;
  setTimer?: (fn: () => void, ms: number) => { cancel(): void };
  maxInFlight?: number;
  backoffMs?: (attempt: number) => number;
}

const SOPHIA_ADDRESS = /^agent:([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\/sophia$/;
/** The Support installation id in agent:<installation>/sophia, or undefined. */
export const installationOf = (recipient: string) => SOPHIA_ADDRESS.exec(recipient)?.[1];

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('sophia_model_timeout')), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

const defaultTimer = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  (t as { unref?: () => void }).unref?.();
  return { cancel: () => clearTimeout(t) };
};

export class SophiaAnswerRunner {
  private readonly active = new Map<string, Promise<void>>();
  private readonly again = new Set<string>();
  private readonly pending = new Set<string>();
  private readonly timers = new Set<{ cancel(): void }>();
  private stopped = false;
  private readonly maxInFlight: number;

  constructor(private readonly d: SophiaRunnerDeps) {
    this.maxInFlight = Math.max(1, Math.trunc(d.maxInFlight ?? SOPHIA_MAX_IN_FLIGHT));
  }

  private now(): number { return (this.d.now ?? Date.now)(); }

  private log(event: string, fields: SophiaLogFields): void {
    try { (this.d.log ?? ((e, f) => console.log(JSON.stringify({ event: e, component: 'sophia-messaging', ...f }))))(event, fields); }
    catch { /* logging never affects a job */ }
  }

  /** Works this tenant's queued jobs, one at a time, without blocking the caller. */
  kick(tenantId: string): void {
    if (this.stopped || typeof tenantId !== 'string' || !tenantId) return;
    if (this.active.has(tenantId)) { this.again.add(tenantId); return; }
    if (this.active.size >= this.maxInFlight) { this.pending.add(tenantId); return; }
    this.pending.delete(tenantId);
    const run = this.runTenant(tenantId)
      .catch(() => { this.log('sophia.tenant_failed', { tenantId }); return false; })
      .then((more) => {
        this.active.delete(tenantId);
        if (this.again.delete(tenantId) || more) this.pending.add(tenantId);
        this.startPending();
      });
    this.active.set(tenantId, run);
  }

  private startPending(): void {
    for (const tenantId of [...this.pending]) {
      if (this.stopped || this.active.size >= this.maxInFlight) return;
      this.pending.delete(tenantId);
      this.kick(tenantId);
    }
  }

  /** Resolves once no tenant is being worked (for tests and shutdown). */
  async idle(): Promise<void> {
    while (this.active.size > 0) await Promise.allSettled([...this.active.values()]);
  }

  /** Stops taking work and waits up to graceMs for jobs in flight; an interrupted job resumes after its lease runs out. */
  async stop(opts: { graceMs?: number } = {}): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) t.cancel();
    this.timers.clear();
    this.pending.clear();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.idle(),
      new Promise<void>((resolve) => { timer = setTimeout(() => resolve(), opts.graceMs ?? 20_000); }),
    ]).finally(() => clearTimeout(timer));
  }

  private later(tenantId: string, ms: number): void {
    if (this.stopped) return;
    const timer = (this.d.setTimer ?? defaultTimer)(() => { this.timers.delete(timer); this.kick(tenantId); }, Math.max(0, ms));
    this.timers.add(timer);
  }

  private async runTenant(tenantId: string): Promise<boolean> {
    do {
      this.again.delete(tenantId);
      for (let i = 0; i < JOBS_PER_TURN; i++) {
        if (this.stopped) return false;
        let job: AnswerJobRow | undefined;
        try {
          job = await this.d.jobs.lease(tenantId, { leaseMs: SOPHIA_LEASE_MS, maxAttempts: SOPHIA_MAX_ATTEMPTS });
        } catch {
          this.log('sophia.lease_failed', { tenantId });
          return false;
        }
        if (!job) break;
        if (i === JOBS_PER_TURN - 1) this.again.add(tenantId);
        const started = this.now();
        try {
          await this.processJob(job);
        } catch {
          this.log('sophia.job_failed', { tenantId, messageId: job.message_id, attempt: job.attempts, durationMs: this.now() - started });
          this.later(tenantId, SOPHIA_LEASE_MS + 1_000);
        }
      }
    } while (this.again.has(tenantId) && !this.stopped && this.pending.size === 0);
    return this.again.has(tenantId);
  }

  /** One leased job, from its current state to a final state, a retry, or a reply awaiting resend. */
  async processJob(job: AnswerJobRow): Promise<void> {
    const ids = { tenantId: job.tenant_id, messageId: job.message_id };
    this.log('sophia.job_leased', { ...ids, attempt: job.attempts });
    if (this.pastDeadline(job)) return this.finish(job, 'expired', 'deadline');

    // A reply already persisted is resent as it is, never written again.
    if (job.answer_text !== null && job.reply_state !== null) {
      const proofExpiresAt = job.proof_expires_at ? Date.parse(job.proof_expires_at) : null;
      return this.deliver(job, { text: job.answer_text, state: job.reply_state, reason: job.reason, proofExpiresAt: Number.isFinite(proofExpiresAt) ? proofExpiresAt : null });
    }
    const questionText = job.question_text;
    const installationId = installationOf(job.recipient_address);
    if (questionText === null || !installationId) return this.finish(job, 'failed', 'malformed_job');

    const verification = await this.verify(job);
    if (verification.status === 'rejected') return this.finish(job, 'refused', 'unverified');
    if (verification.status === 'unavailable') return this.retryLater(job, 'verify_unavailable');
    const proof = verification.proof;
    const check = checkStaffQuestionProof(job, proof, this.now());
    if (!check.ok) return this.finish(job, 'refused', check.reason);

    let asker: SophiaAsker | null;
    try {
      asker = await this.d.resolveAsker({ tenantId: proof.tenantId, accountId: proof.accountId, subject: proof.subject, installationId });
    } catch (error) {
      return this.retryLater(job, 'membership_unavailable', failureCause(error));
    }
    if (!asker || asker.tenantId !== job.tenant_id || asker.accountId !== proof.accountId || asker.subject !== proof.subject) {
      return this.reply(job, proof.expiresAt, SOPHIA_NO_MEMBERSHIP_TEXT, 'refused', 'no_membership');
    }

    let hire: { instanceId: string } | null;
    try {
      hire = await this.d.findHire(asker);
    } catch (error) {
      return this.retryLater(job, 'hire_unavailable', failureCause(error));
    }
    if (!hire || typeof hire.instanceId !== 'string' || !hire.instanceId) {
      return this.reply(job, proof.expiresAt, SOPHIA_NOT_HIRED_TEXT, 'refused', 'not_hired');
    }

    let context: Awaited<ReturnType<SophiaRunnerDeps['context']>>;
    try {
      context = await this.d.context(asker, questionText);
    } catch (error) {
      return this.retryLater(job, 'read_unavailable', failureCause(error));
    }
    this.log('sophia.read', { ...ids, issues: context.issues, problems: context.problems, trends: context.trends });

    const messages = buildSophiaMessages(context.prompt, questionText, new Date(this.now()));
    let content: string | undefined;
    for (let tries = 1; tries <= SOPHIA_MODEL_TRIES && content === undefined; tries++) {
      // Each try can take a full timeout: hold the lease for it, or stop if another worker took the job over.
      if (!await this.d.jobs.renew(job.tenant_id, job.message_id, job.attempts, SOPHIA_LEASE_MS)) {
        this.log('sophia.lease_lost', ids);
        return;
      }
      const started = this.now();
      try {
        const completion = await withTimeout(this.d.complete(asker, { instanceId: hire.instanceId, messages }), SOPHIA_MODEL_TIMEOUT_MS);
        if ('budgetExhausted' in completion) {
          this.log('sophia.model_budget_exhausted', { ...ids, tries });
          return this.reply(job, proof.expiresAt, SOPHIA_UNAVAILABLE_TEXT, 'failed', 'budget_exhausted');
        }
        content = typeof completion.content === 'string' ? completion.content : '';
        this.log('sophia.model_completed', { ...ids, tries, durationMs: this.now() - started });
      } catch {
        this.log('sophia.model_failed', { ...ids, tries, durationMs: this.now() - started });
      }
    }
    if (content === undefined) return this.reply(job, proof.expiresAt, SOPHIA_UNAVAILABLE_TEXT, 'failed', 'model_unavailable');
    const text = sanitizeSophiaAnswer(content);
    if (!text) return this.reply(job, proof.expiresAt, SOPHIA_UNAVAILABLE_TEXT, 'failed', 'empty_answer');
    return this.reply(job, proof.expiresAt, text, 'answered', null);
  }

  private pastDeadline(job: AnswerJobRow): boolean {
    const deadline = Date.parse(job.deadline_at);
    return !(Number.isFinite(deadline) && this.now() < deadline);
  }

  private async verify(job: AnswerJobRow): Promise<StaffQuestionVerification> {
    try { return await this.d.verify({ tenantId: job.tenant_id, messageId: job.message_id }); }
    catch { return { status: 'unavailable', reason: 'network' }; }
  }

  private async finish(job: AnswerJobRow, state: FinalState, reason: string | null): Promise<void> {
    const ok = await this.d.jobs.finish(job.tenant_id, job.message_id, job.attempts, state, reason);
    this.log(ok ? 'sophia.job_finished' : 'sophia.lease_lost', { tenantId: job.tenant_id, messageId: job.message_id, state, reason, attempt: job.attempts });
  }

  /** Back to the queue after a backoff, unless out of attempts or the backoff would pass the deadline. */
  private async retryLater(job: AnswerJobRow, reason: string, cause?: string): Promise<void> {
    if (job.attempts >= SOPHIA_MAX_ATTEMPTS) {
      this.log('sophia.last_failure', { tenantId: job.tenant_id, messageId: job.message_id, reason, attempt: job.attempts, ...(cause ? { cause } : {}) });
      return this.finish(job, 'failed', 'attempts_exhausted');
    }
    const now = this.now();
    const next = now + (this.d.backoffMs ?? sophiaBackoffMs)(job.attempts);
    if (next >= Date.parse(job.deadline_at)) return this.finish(job, 'expired', reason);
    const ok = await this.d.jobs.requeue(job.tenant_id, job.message_id, job.attempts, new Date(next).toISOString(), reason);
    this.log(ok ? 'sophia.retry_scheduled' : 'sophia.lease_lost', { tenantId: job.tenant_id, messageId: job.message_id, reason, attempt: job.attempts, ...(cause ? { cause } : {}) });
    if (ok) this.later(job.tenant_id, next - now);
  }

  /** Persists the reply (or keeps one already persisted), then delivers it. */
  private async reply(job: AnswerJobRow, proofExpiresAt: number, text: string, state: AnswerReplyState, reason: string | null): Promise<void> {
    const persisted = await this.d.jobs.persistReply(job.tenant_id, job.message_id, job.attempts, { text, state, reason, proofExpiresAt });
    if (!persisted) {
      this.log('sophia.lease_lost', { tenantId: job.tenant_id, messageId: job.message_id });
      return;
    }
    this.log('sophia.reply_persisted', { tenantId: job.tenant_id, messageId: job.message_id, state: persisted.state, reason: persisted.reason });
    return this.deliver(job, persisted);
  }

  /** Sends a persisted reply while it is still wanted and the asker is still proven; final state on success. */
  private async deliver(job: AnswerJobRow, reply: PersistedReply): Promise<void> {
    const ids = { tenantId: job.tenant_id, messageId: job.message_id };
    if (this.pastDeadline(job)) return this.finish(job, 'expired', 'deadline');
    if (reply.proofExpiresAt === null || !(this.now() < reply.proofExpiresAt)) {
      const verification = await this.verify(job);
      if (verification.status === 'rejected') return this.finish(job, 'expired', 'unverified');
      if (verification.status === 'unavailable') return this.retryLater(job, 'verify_unavailable');
      const check = checkStaffQuestionProof(job, verification.proof, this.now());
      if (!check.ok) return this.finish(job, 'refused', check.reason);
    }
    try {
      await this.d.send({ ...ids, from: job.recipient_address, to: job.sender_address, text: reply.text });
    } catch {
      // Still leased: when the lease runs out the next lease resends this same text.
      this.log('sophia.send_failed', { ...ids, attempt: job.attempts });
      this.later(job.tenant_id, SOPHIA_LEASE_MS + 1_000);
      return;
    }
    this.log('sophia.reply_sent', { ...ids, state: reply.state });
    return this.finish(job, reply.state, reply.reason);
  }
}
