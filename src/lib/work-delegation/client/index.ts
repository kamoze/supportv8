// Work Delegation client: one library every app uses to send work and to receive it.
//
//   const wd = new WorkDelegationClient({ baseUrl, installationId, token, store, receiptKey, grant });
//   await wd.submit({ ... }, { idempotencyKey });            // send
//   wd.consume({ admit, run, onControl });                    // receive (claim → admit → run → report)
//   wd.pullResults(subscriptionId, (event) => ...);           // outcomes of work this app sent
//   wd.control(jobId, { action: 'approve' }, key, revision);  // steer work this app sent
//   wd.queueControl(queueId, 'pause', key, revision);         // pause/resume/drain this app's queue
//
// Idempotency lives here so app handlers don't have to think about it:
//   - submit: same idempotency key + same spec → same job, safe to retry forever
//   - receive: the first admission decision per dispatch_id is stored and replayed on every redelivery,
//     so admit and run each happen once even if a lease expires or the process crashes
//   - events: producer_seq is allocated and the event stored before publishing; publishing retries
//     until acknowledged, and duplicates are ignored by the platform
//   - results and controls: deduped by id before the handler sees them
// Portable: depends only on node:, jose (v5 or v6) and postgres (for PostgresClientStore). Apps vendor
// this directory pinned by commit and SHA-256; see docs/client-vendoring.md.
import { CompactSign } from 'jose';
import { canonicalize, specDigest, ulid } from './canonical.js';
import type { AdmissionDecision, ClientStore, OutboundEvent } from './store.js';

export * from './store.js';
export { specDigest } from './canonical.js';

export interface ClientOptions {
  baseUrl: string;
  installationId: string;
  /**
   * Multi-tenant apps: the tenant this client acts for, sent as X-SV8-Tenant-Id with a service token.
   * Use one client per tenant (see listServiceInstallations). Omit when the token carries the tenant.
   */
  tenantId?: string;
  /** Workload token for audience work-delegation. */
  token: () => Promise<string>;
  store: ClientStore;
  /** Ed25519 key that signs this app's admission receipts. Required to consume. */
  receiptKey?: CryptoKey | Uint8Array;
  /** X-WD-Grant issued by Action Gateway for this app's submissions. Required to submit. */
  grant?: (target: { capability_id?: string }) => Promise<string>;
  fetcher?: typeof fetch;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

/** Multi-tenant apps: the tenants where this service is installed, with its installation in each. */
export async function listServiceInstallations(o: { baseUrl: string; token: () => Promise<string>; fetcher?: typeof fetch }):
  Promise<{ tenant_id: string; installation_id: string }[]> {
  const res = await (o.fetcher ?? fetch)(`${o.baseUrl.replace(/\/+$/, '')}/v1/service/installations`, {
    headers: { authorization: `Bearer ${await o.token()}` }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new WorkDelegationError(res.status, 'service_installations_unavailable', `HTTP ${res.status}`, res.status >= 500);
  return ((await res.json()) as { items: { tenant_id: string; installation_id: string }[] }).items;
}

export interface Job {
  dispatch_id: string;
  job_id: string;
  capability_id: string;
  capability_version: string;
  origin_ref: { type: string; id: string };
  input?: Record<string, unknown>;
  input_ref?: Record<string, unknown>;
  allowed_effects: string[];
  tiers: Record<string, string>;
  evidence_required: string[];
  deadline: { admit_by?: string; complete_by: string };
  spec_digest: string;
  /** Present when a person retried a failed run: resume from from_step of the dispatch it replaces. */
  retry_of?: { dispatch_id: string; destination_run_id?: string; from_step?: number };
}

export interface OriginTerminalReceipt {
  job_id: string;
  event: {
    id: string; subject: string; source: string; spec_digest: string; journal_seq: number;
    type: 'delegation.run.succeeded' | 'delegation.run.failed' | 'delegation.run.cancelled';
    data: Record<string, unknown>; evidence?: Evidence[];
  };
  receipt: { id: string; kind: 'event'; subject: string; spec_digest: string; issued_by: string; issued_at: string; jws: string };
}

export interface Evidence { type: string; ref: string; sha256: string; media: string }

/** What a run handler uses to report back. Every call is durable before it returns. */
export interface Reporter {
  progress(note: string, state?: 'running' | 'waiting'): Promise<void>;
  evidence(items: Evidence[], note?: string): Promise<void>;
  inputRequired(question: string): Promise<void>;
  approvalRequired(summary: string, effect: string, tier: string): Promise<void>;
  succeeded(output?: Record<string, unknown>, evidence?: Evidence[]): Promise<void>;
  failed(code: string, message?: string): Promise<void>;
  cancelled(note?: string): Promise<void>;
  /**
   * Run one step and report it with timing and the tool or action used. A step boundary: with
   * stepControls on, a pause holds the run before the next step, and a stop lets the step in flight
   * finish, runs compensate (if given) to undo it, reports the run cancelled and throws RunStopped.
   * summary is plain words and is shown outside your app only if you share content with Runtime.
   */
  step<T>(info: { summary?: string; tool?: string }, fn: () => Promise<T>, opts?: { compensate?: (result: T) => Promise<void> }): Promise<T>;
  /** A step boundary without a step: holds here while paused, throws RunStopped when stopped. */
  checkpoint(): Promise<void>;
  /** Name the job in plain words and say whether Runtime may show its content (default: it may not). */
  describe(info: { title?: string; shareWithRuntime?: boolean }): Promise<void>;
}

/** Thrown out of step() and checkpoint() after a stop was honoured; the run has already reported cancelled. */
export class RunStopped extends Error {
  constructor() { super('run stopped'); }
}

export interface Control {
  control_id: string;
  dispatch_id: string;
  job_id: string;
  action: 'cancel' | 'answer' | 'approve' | 'reject' | 'pause' | 'resume';
  payload: Record<string, unknown>;
}

export interface ConsumerHandlers {
  /** Decide quickly whether to take the job; return your own run id. Called once per dispatch, ever. */
  admit(job: Job): Promise<{ accept: true; runId: string } | { accept: false; reason: string }>;
  /** Do the work. Called once per accepted dispatch (and again after a crash only if it never started). */
  run(job: Job, report: Reporter): Promise<void>;
  /**
   * Called after a restart for accepted work whose run had started but not finished. Reattach to your
   * own durable run by job.dispatch_id / runId. Without it, interrupted runs are left to the app.
   */
  resume?(job: Job, runId: string, report: Reporter): Promise<void>;
  /** Handle a control for a running job. Report the effect through the job's reporter, e.g. cancelled(). */
  onControl?(control: Control, report: Reporter): Promise<'applied' | 'pending' | 'unsupported' | 'too_late'>;
  /**
   * Let the client handle pause, resume and stop at step boundaries (report.step / report.checkpoint).
   * Declare pause, resume and cancel in the capability manifest's controls when you turn this on.
   */
  stepControls?: boolean;
}

export class WorkDelegationError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable: boolean) {
    super(message);
  }
}

/** Controls an origin sends on a job it submitted. Queue actions go through queueControl(). */
export type JobControlAction = 'cancel' | 'answer' | 'approve' | 'reject' | 'redrive' | 'replace' | 'reconcile' | 'pause' | 'resume' | 'retry';
export type QueueControlAction = 'pause' | 'resume' | 'drain';

export interface JobControlPayload {
  reason?: string;
  /** Required for action=answer. */
  answer?: Record<string, unknown>;
  /** Required for action=replace. */
  replacement_target?: { capability_id: string; version: string; installation_id?: string };
}

export interface ControlResult {
  control_id: string;
  /** applied, pending (the destination still has to act) or rejected (with reason, e.g. too_late). */
  state: string;
  subject_revision: number;
  receipt: Record<string, unknown>;
  reason?: string;
  /** True when Work Delegation answered from an earlier control with the same idempotency key. */
  replayed: boolean;
}

export interface QueueControlResult {
  control_id: string;
  state: string;
  subject_revision: number;
  admission_state: string;
  released: number;
  receipt: Record<string, unknown>;
}

const CONTROL_KEY = /^[A-Za-z0-9._:-]{8,128}$/;
const JOB_ID = /^job_[0-9A-HJKMNP-TV-Z]{26}$/;
const QUEUE_ID = /^q_[0-9A-HJKMNP-TV-Z]{26}$/;

/** If-Match takes the subject's revision: a number, or the ETag the server returned ("3"). */
function ifMatchHeader(revision: number | string): string {
  const raw = typeof revision === 'number' ? String(revision) : revision.trim().replace(/^"(\d+)"$/, '$1');
  if (!/^\d+$/.test(raw)) throw new WorkDelegationError(400, 'invalid_request', 'ifMatch must be a revision number', false);
  return `"${raw}"`;
}

const TERMINAL = new Set(['delegation.run.succeeded', 'delegation.run.failed', 'delegation.run.cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Per-run hold state for step boundaries (stepControls). In memory: WD re-delivers pending controls after a restart. */
interface Hold {
  pauseControl?: string;
  paused: boolean;
  stopControl?: string;
  wake?: () => void;
}

export class WorkDelegationClient {
  private readonly f: typeof fetch;
  private stopped = false;
  private readonly running = new Set<string>();
  private readonly holds = new Map<string, Hold>();
  private readonly log: NonNullable<ClientOptions['log']>;

  constructor(private readonly o: ClientOptions) {
    this.f = o.fetcher ?? fetch;
    this.log = o.log ?? ((m, e) => console.log(`[wd-client] ${m}`, e ?? ''));
  }

  private async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers }> {
    const res = await this.f(`${this.o.baseUrl.replace(/\/+$/, '')}${path}`, {
      method, redirect: 'error', cache: 'no-store',
      headers: { authorization: `Bearer ${await this.o.token()}`, ...(this.o.tenantId ? { 'x-sv8-tenant-id': this.o.tenantId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : undefined;
    if (res.status >= 400) {
      throw new WorkDelegationError(res.status, parsed?.code ?? 'unknown', parsed?.detail ?? `HTTP ${res.status}`, !!parsed?.retryable);
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }

  // ---------------------------------------------------------------- send

  /** Submit a job. Retrying with the same idempotency key returns the same job. */
  async submit(spec: Omit<Record<string, unknown>, 'spec_digest'> & { origin_ref: { type: string; id: string } },
    opts: { idempotencyKey: string; retries?: number }): Promise<Record<string, any>> {
    if (!this.o.grant) throw new Error('submit needs a grant');
    const body = { ...spec } as Record<string, unknown>;
    body.spec_digest = specDigest(body);
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.call('POST', '/v1/jobs', body, { 'idempotency-key': opts.idempotencyKey, 'x-wd-grant': await this.o.grant((spec as { target?: { capability_id?: string } }).target ?? {}) })).body;
      } catch (err) {
        const e = err as WorkDelegationError;
        const retryable = !(e instanceof WorkDelegationError) || e.retryable;
        if (!retryable || attempt >= (opts.retries ?? 5)) throw err;
        await sleep(Math.min(30_000, 500 * 2 ** attempt));
      }
    }
  }

  /** Resolve a terminal notification for a job this installation originated. The journal supplies the outcome. */
  async getTerminalReceipt(jobId: string, eventId: string): Promise<OriginTerminalReceipt> {
    if (!/^job_[0-9A-HJKMNP-TV-Z]{26}$/.test(jobId) || !/^evt_[0-9A-Za-z_-]{10,64}$/.test(eventId)) {
      throw new WorkDelegationError(400, 'invalid_request', 'Invalid job or event ID', false);
    }
    const result = await this.call('GET', `/v1/jobs/${jobId}/events/${eventId}/terminal-receipt`);
    return result.body;
  }

  /**
   * Send a control on a job this installation originated: cancel, answer, approve, reject, redrive,
   * replace or reconcile. ifMatch is the job revision the caller last saw; a moved job is refused with
   * 412 revision_mismatch. Retrying with the same idempotency key and payload returns the first
   * control (replayed: true). Keys are unique across every control in the tenant, from every app, so
   * derive one from your app and the user's action id (for example `tasks:<actionId>`). A different
   * payload under the same key is refused with 409 idempotency_conflict. Replace needs a grant, like submit.
   */
  async control(jobId: string, control: { action: JobControlAction; payload?: JobControlPayload }, idempotencyKey: string,
    ifMatch: number | string): Promise<ControlResult> {
    if (!JOB_ID.test(jobId)) throw new WorkDelegationError(400, 'invalid_request', 'Invalid job ID', false);
    if (!CONTROL_KEY.test(idempotencyKey)) throw new WorkDelegationError(400, 'invalid_request', 'Idempotency key format invalid', false);
    if (control.action === 'replace' && !this.o.grant) throw new Error('replace needs a grant');
    const headers: Record<string, string> = { 'idempotency-key': idempotencyKey, 'if-match': ifMatchHeader(ifMatch) };
    if (control.action === 'replace' && this.o.grant) {
      const capabilityId = control.payload?.replacement_target?.capability_id;
      headers['x-wd-grant'] = await this.o.grant(capabilityId ? { capability_id: capabilityId } : {});
    }
    const r = await this.call('POST', `/v1/jobs/${jobId}/controls`, { ...(control.payload ?? {}), action: control.action }, headers);
    return { ...r.body, replayed: r.headers.get('idempotent-replayed') === 'true' };
  }

  /**
   * Pause, resume or drain a queue. Only the queue's destination installation may control it.
   * ifMatch is the queue revision from GET /v1/queues/{id}; a moved queue is refused with 412, so after
   * a lost response re-read the queue before retrying.
   */
  async queueControl(queueId: string, action: QueueControlAction, idempotencyKey: string, ifMatch: number | string): Promise<QueueControlResult> {
    if (!QUEUE_ID.test(queueId)) throw new WorkDelegationError(400, 'invalid_request', 'Invalid queue ID', false);
    if (!CONTROL_KEY.test(idempotencyKey)) throw new WorkDelegationError(400, 'invalid_request', 'Idempotency key format invalid', false);
    return (await this.call('POST', `/v1/queues/${queueId}/controls`, { action },
      { 'idempotency-key': idempotencyKey, 'if-match': ifMatchHeader(ifMatch) })).body;
  }

  /**
   * Create a result subscription for work this app sends. Pull is the default; push needs a route
   * registered for this installation. Store the returned id with your cursor; one per app is enough.
   */
  async subscribe(opts: { mode: 'pull' | 'push'; filter?: Record<string, unknown> } = { mode: 'pull' }): Promise<{ id: string; mode: string; state: string }> {
    return (await this.call('POST', '/v1/subscriptions', { mode: opts.mode, ...(opts.filter ? { filter: opts.filter } : {}) })).body;
  }

  /** Read outcomes of work this app sent, each event once. Returns the next cursor. */
  async pullResults(subscriptionId: string, handle: (event: Record<string, any>) => Promise<void>, cursor?: string): Promise<string> {
    let next = cursor ?? '';
    for (;;) {
      const r = await this.call('GET', `/v1/subscriptions/${subscriptionId}/events?limit=200${next ? `&cursor=${next}` : ''}`);
      // Handle first, then mark seen: a crash in between re-delivers, never drops.
      for (const e of r.body.items) {
        if (await this.o.store.hasSeen('result', e.id)) continue;
        await handle(e);
        await this.o.store.firstSeen('result', e.id);
      }
      next = r.body.next_cursor;
      if (r.body.items.length < 200) return next;
    }
  }

  // ---------------------------------------------------------------- receive

  private hold(dispatchId: string): Hold {
    let h = this.holds.get(dispatchId);
    if (!h) { h = { paused: false }; this.holds.set(dispatchId, h); }
    return h;
  }

  private async controlOutcome(controlId: string, outcome: 'applied' | 'pending' | 'unsupported' | 'too_late' | 'failed'): Promise<void> {
    await this.call('POST', `/v1/adapters/${this.o.installationId}/controls/${controlId}`, { outcome });
  }

  /** A step boundary: honour a stop, then hold while paused until resumed or stopped. */
  private async boundary(job: Job, report: Reporter): Promise<void> {
    const h = this.holds.get(job.dispatch_id);
    if (!h) return;
    if (h.stopControl) { await report.cancelled('stopped at a step boundary'); throw new RunStopped(); }
    if (h.pauseControl && !h.paused) {
      await this.controlOutcome(h.pauseControl, 'applied');
      h.paused = true;
    }
    while (h.paused && !h.stopControl) await new Promise<void>((resolve) => { h.wake = resolve; });
    if (h.stopControl) { await report.cancelled('stopped while paused'); throw new RunStopped(); }
  }

  private async nextStepIndex(dispatchId: string): Promise<number> {
    let max = 0;
    for (const e of await this.o.store.eventsFrom(dispatchId, 1)) {
      const n = Number(((e.event.data as Record<string, unknown> | undefined)?.step as { index?: number } | undefined)?.index ?? 0);
      if (n > max) max = n;
    }
    return max + 1;
  }

  private reporter(job: Job): Reporter {
    const emit = (type: string, data: Record<string, unknown> = {}, evidence?: Evidence[]) => this.emit(job, type, data, evidence);
    const self = this;
    const report: Reporter = {
      progress: (note, state = 'running') => emit('delegation.run.progressed', { state, note }),
      evidence: (items, note) => emit('delegation.run.evidence_added', note ? { note } : {}, items),
      inputRequired: (question) => emit('delegation.run.input_required', { state: 'waiting', question }),
      approvalRequired: (summary, effect, tier) => emit('delegation.run.approval_required', { state: 'waiting', approval: { summary, effect, tier } }),
      succeeded: (output, evidence) => emit('delegation.run.succeeded', { state: 'succeeded', ...(output ? { output } : {}) }, evidence),
      failed: (code, message) => emit('delegation.run.failed', { state: 'failed', error: { code, ...(message ? { message } : {}) } }),
      cancelled: (note) => emit('delegation.run.cancelled', { state: 'cancelled', ...(note ? { note } : {}) }),
      async step(info, fn, opts) {
        await self.boundary(job, report);
        const index = await self.nextStepIndex(job.dispatch_id);
        const base = { index, ...(info.tool ? { tool: info.tool } : {}), ...(info.summary ? { summary: info.summary } : {}) };
        const startedAt = nowIso();
        await emit('delegation.run.progressed', { state: 'running', step: { ...base, status: 'started', started_at: startedAt } });
        let result: Awaited<ReturnType<typeof fn>>;
        try {
          result = await fn();
        } catch (err) {
          await emit('delegation.run.progressed', { state: 'running', step: { ...base, status: 'failed', started_at: startedAt, finished_at: nowIso() } });
          throw err;
        }
        // A stop that arrived while the step ran: the step has finished; undo it if the app can, then stop.
        if (self.holds.get(job.dispatch_id)?.stopControl) {
          if (opts?.compensate) await opts.compensate(result);
          await emit('delegation.run.progressed', { state: 'running', step: { ...base, status: opts?.compensate ? 'compensated' : 'succeeded', started_at: startedAt, finished_at: nowIso() } });
          await report.cancelled(opts?.compensate ? 'stopped: the step in flight was undone' : 'stopped after the step in flight finished');
          throw new RunStopped();
        }
        await emit('delegation.run.progressed', { state: 'running', step: { ...base, status: 'succeeded', started_at: startedAt, finished_at: nowIso() } });
        await self.boundary(job, report);
        return result;
      },
      checkpoint: () => self.boundary(job, report),
      describe: (info) => emit('delegation.run.progressed', { ...(info.title ? { title: info.title.slice(0, 200) } : {}),
        runtime_share: info.shareWithRuntime ? 'content' : 'none' }),
    };
    return report;
  }

  private async emit(job: Job, type: string, data: Record<string, unknown>, evidence?: Evidence[]): Promise<void> {
    await this.o.store.appendEvent(job.dispatch_id, (seq) => ({
      specversion: '1.0', id: `evt_${job.dispatch_id.slice(4)}_${seq}`, type, source: this.o.installationId,
      subject: job.dispatch_id, producer_seq: seq, time: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      spec_digest: job.spec_digest, data, ...(evidence?.length ? { evidence } : {}),
    }));
    await this.flush();
  }

  private flushing: Promise<number> = Promise.resolve(0);

  /** Publish stored events in order; stops at the first failure per dispatch and retries on the next call. */
  flush(): Promise<number> {
    // Serialize: concurrent flushes would publish out of order and create needless gaps.
    const next = this.flushing.catch(() => 0).then(() => this.flushNow());
    this.flushing = next;
    return next;
  }

  private async flushNow(): Promise<number> {
    let sent = 0;
    const blocked = new Set<string>();
    for (const e of await this.o.store.unpublished(500)) {
      if (blocked.has(e.dispatch_id)) continue;
      try {
        await this.call('POST', `/v1/jobs/${e.job_id}/events`, e.event);
        await this.o.store.markPublished(e.dispatch_id, e.producer_seq);
        sent++;
      } catch (err) {
        const w = err as WorkDelegationError;
        // A conflict on our own stored event means the platform already holds a different body for
        // this id: a bug, not something retrying fixes. Everything else is retried later, in order.
        if (w instanceof WorkDelegationError && w.code === 'event_conflict') this.log('event conflict', { dispatch_id: e.dispatch_id, seq: e.producer_seq });
        blocked.add(e.dispatch_id);
      }
    }
    return sent;
  }

  private async sign(dispatchId: string, digest: string): Promise<Record<string, unknown>> {
    if (!this.o.receiptKey) throw new Error('consume needs receiptKey');
    const unsigned = { id: `rcp_${ulid()}`, kind: 'destination_admission', subject: dispatchId, spec_digest: digest,
      issued_by: this.o.installationId, issued_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') };
    const jws = await new CompactSign(new TextEncoder().encode(canonicalize(unsigned))).setProtectedHeader({ alg: 'EdDSA' }).sign(this.o.receiptKey);
    const [h, , s] = jws.split('.');
    return { ...unsigned, jws: `${h}..${s}` };
  }

  /** Process one claim. Exposed for tests; consume() calls it for every claim. */
  async handleClaim(claim: { fencing_token: number; admit: Job }, h: ConsumerHandlers): Promise<void> {
    const job = claim.admit;
    const { decision, created } = await this.o.store.recordAdmission(job.dispatch_id, job.job_id, job.spec_digest, async (): Promise<AdmissionDecision> => {
      const d = await h.admit(job);
      return d.accept
        ? { outcome: 'accepted', destination_run_id: d.runId, receipt: await this.sign(job.dispatch_id, job.spec_digest) }
        : { outcome: 'rejected', reason_code: d.reason };
    });
    try {
      await this.call('POST', `/v1/adapters/${this.o.installationId}/claims/${job.dispatch_id}`,
        { action: 'respond', fencing_token: claim.fencing_token, response: { dispatch_id: job.dispatch_id, ...decision } });
    } catch (err) {
      // Another delivery already recorded the same answer, or the work was withdrawn: nothing to do.
      if (!(err instanceof WorkDelegationError) || !['lease_lost', 'invalid_transition', 'revision_mismatch'].includes(err.code)) throw err;
      // Changed under us (withdrawn, cancelled, or re-offered): the next claim, if any, carries the current state.
      if (err.code === 'invalid_transition' || err.code === 'revision_mismatch') return;
    }
    if (decision.outcome !== 'accepted') return;
    const events = await this.o.store.eventsFrom(job.dispatch_id, 1);
    const finished = events.some((e) => TERMINAL.has(String(e.event.type)));
    if (finished || this.running.has(job.dispatch_id)) return;
    if (events.length === 0) {
      // Accepted but the run never started (first delivery, or a crash right after admission).
      await this.reporter(job).progress('accepted', 'running');
      this.startRun(job, h, []);
    } else if (!created && h.resume) {
      this.running.add(job.dispatch_id);
      void h.resume(job, decision.destination_run_id, this.reporter(job)).finally(() => this.running.delete(job.dispatch_id));
    }
  }

  private startRun(job: Job, h: ConsumerHandlers, existing: OutboundEvent[]): void {
    if (this.running.has(job.dispatch_id) || existing.some((e) => TERMINAL.has(String(e.event.type)))) return;
    this.running.add(job.dispatch_id);
    const report = this.reporter(job);
    void h.run(job, report)
      .catch(async (err) => {
        if (err instanceof RunStopped) return;
        await report.failed('handler_error', String((err as Error)?.message ?? err)).catch(() => {});
      })
      .finally(() => { this.running.delete(job.dispatch_id); this.holds.delete(job.dispatch_id); });
  }

  /** Fetch and handle pending controls once. */
  async pollControls(h: ConsumerHandlers): Promise<number> {
    if (!h.onControl && !h.stepControls) return 0;
    const r = await this.call('GET', `/v1/adapters/${this.o.installationId}/controls`);
    let n = 0;
    for (const c of r.body.items as Control[]) {
      if (h.stepControls && (c.action === 'pause' || c.action === 'resume' || c.action === 'cancel')) {
        if (await this.stepControl(c)) n++;
        continue;
      }
      if (!h.onControl) continue;
      const admission = await this.o.store.getAdmission(c.dispatch_id);
      if (!admission || !(await this.o.store.firstSeen('control', c.control_id))) continue;
      const job = { dispatch_id: c.dispatch_id, job_id: admission.jobId, spec_digest: admission.specDigest } as Job;
      const outcome = await h.onControl(c, this.reporter(job));
      await this.call('POST', `/v1/adapters/${this.o.installationId}/controls/${c.control_id}`, { outcome });
      n++;
    }
    return n;
  }

  /**
   * Pause, resume and stop for step-reporting runs. WD hands a control out until it has an outcome, so
   * these are deduplicated in memory: after a restart a still-pending control is simply applied again.
   */
  private async stepControl(c: Control): Promise<boolean> {
    // Only the process running the job acts; another replica leaves the control for it. A run that has
    // ended resolves its pending pause and resume through its terminal event.
    if (!this.running.has(c.dispatch_id)) return false;
    const h = this.hold(c.dispatch_id);
    switch (c.action) {
      case 'pause':
        if (h.pauseControl === c.control_id) return false;
        h.pauseControl = c.control_id; // applied at the next step boundary
        return true;
      case 'resume':
        if (h.pauseControl && !h.paused) await this.controlOutcome(h.pauseControl, 'too_late'); // resumed before it held
        h.pauseControl = undefined;
        h.paused = false;
        await this.controlOutcome(c.control_id, 'applied');
        h.wake?.();
        return true;
      case 'cancel':
        if (h.stopControl === c.control_id) return false;
        h.stopControl = c.control_id; // resolved by the run's cancelled event
        h.wake?.();
        return true;
      default:
        return false;
    }
  }

  /** One consumer pass: claim, handle claims, flush events, poll controls. */
  async consumeOnce(h: ConsumerHandlers, opts: { waitSeconds?: number; max?: number } = {}): Promise<number> {
    await this.flush();
    const r = await this.call('POST', `/v1/adapters/${this.o.installationId}/claims?wait_seconds=${opts.waitSeconds ?? 0}&max=${opts.max ?? 10}`);
    for (const c of r.body.claims) {
      // One bad claim must not stop the consumer: the lease expires and the work is offered again.
      await this.handleClaim(c, h).catch((err) => this.log('claim failed; it will be offered again', { dispatch_id: c.admit?.dispatch_id, error: String(err) }));
    }
    await this.pollControls(h);
    return r.body.claims.length;
  }

  /** After a restart: publish anything stored but unsent, and reattach interrupted runs. */
  async recover(h: ConsumerHandlers): Promise<number> {
    await this.flush();
    if (!h.resume) return 0;
    let n = 0;
    for (const r of await this.o.store.openRuns()) {
      if (this.running.has(r.dispatchId)) continue;
      this.running.add(r.dispatchId);
      const job = { dispatch_id: r.dispatchId, job_id: r.jobId, spec_digest: r.specDigest } as Job;
      void h.resume(job, r.runId, this.reporter(job)).finally(() => this.running.delete(r.dispatchId));
      n++;
    }
    return n;
  }

  /** Run until stop(): recover, then long-poll claims, keep publishing, handle controls. */
  async consume(h: ConsumerHandlers): Promise<void> {
    await this.recover(h).catch((err) => this.log('recovery failed', { error: String(err) }));
    while (!this.stopped) {
      try {
        await this.consumeOnce(h, { waitSeconds: 20 });
      } catch (err) {
        this.log('consume pass failed', { error: String(err) });
        await sleep(2_000);
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }
}

// ---------------------------------------------------------------- default grants

/**
 * Grants from Action Gateway's default policy: any app installed in a tenant may delegate to any
 * default capability in that tenant, with the tenant's tiers. Cached per capability until shortly
 * before expiry. Use as the client's `grant` option; an explicitly issued grant can take precedence:
 *   grant: async (t) => (await explicitGrant(t)) ?? provider(t)
 */
export function defaultGrantProvider(o: {
  gatewayUrl: string;
  /** Token for audience servicev8-action-gateway with scope delegation:grants.default. */
  token: () => Promise<string>;
  accountId: string;
  tenantId: string;
  fetcher?: typeof fetch;
  now?: () => number;
}): (target: { capability_id?: string }) => Promise<string> {
  const f = o.fetcher ?? fetch;
  const now = o.now ?? Date.now;
  const cache = new Map<string, { token: string; refreshAt: number }>();
  const pending = new Map<string, Promise<string>>();
  return async (target) => {
    const capability = target.capability_id;
    if (!capability) throw new WorkDelegationError(400, 'grant_target_required', 'Default grants need target.capability_id', false);
    const hit = cache.get(capability);
    if (hit && hit.refreshAt > now()) return hit.token;
    const running = pending.get(capability);
    if (running) return running;
    const p = (async () => {
      try {
        const res = await f(`${o.gatewayUrl.replace(/\/+$/, '')}/v1/delegation/grants/default`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
          headers: { authorization: `Bearer ${await o.token()}`, 'content-type': 'application/json' },
          body: JSON.stringify({ account_id: o.accountId, tenant_id: o.tenantId, capability_id: capability }),
        });
        const b = (await res.json().catch(() => ({}))) as { token?: string; grant?: { expires_at?: string; tenant_id?: string }; error?: string };
        if (!res.ok || typeof b.token !== 'string' || b.grant?.tenant_id !== o.tenantId) {
          throw new WorkDelegationError(res.status, b.error ?? 'grant_unavailable', `Default grant refused (${b.error ?? res.status})`, res.status >= 500);
        }
        const exp = Date.parse(b.grant.expires_at ?? '');
        // Refresh at 80% of the remaining lifetime (at least 30 s before expiry).
        const life = Number.isFinite(exp) ? exp - now() : 0;
        cache.set(capability, { token: b.token, refreshAt: now() + Math.max(0, Math.min(life * 0.8, life - 30_000)) });
        return b.token;
      } finally {
        pending.delete(capability);
      }
    })();
    pending.set(capability, p);
    return p;
  };
}

// ---------------------------------------------------------------- signals (outbound-only)
//
// Apps never expose endpoints. Each app instance holds one outbound connection (GET /v1/stream) and
// is told which tenant has work, results or controls for it; it then calls the same idempotent
// methods as always. A multi-tenant service gets every tenant it is installed in on one connection.
// Signals are hints: on every (re)connect and on a slow sweep the app checks everything anyway.

export type SignalKind = 'work' | 'results' | 'controls';
export interface SignalEvent { kind: SignalKind | 'resync'; tenant_id?: string; installation_id?: string }

/** Holds the stream open, reconnecting with backoff. Every connect delivers a `resync`. */
export function listenForSignals(o: {
  baseUrl: string;
  token: () => Promise<string>;
  /** Only for a tenant-bound client acting through a service token; omit to receive all tenants. */
  tenantId?: string;
  onSignal: (s: SignalEvent) => void;
  fetcher?: typeof fetch;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
  maxBackoffMs?: number;
}): { stop(): void; readonly connected: boolean } {
  const f = o.fetcher ?? fetch;
  let stopped = false;
  let connected = false;
  let abort: AbortController | undefined;
  void (async () => {
    let backoff = 500;
    while (!stopped) {
      abort = new AbortController();
      try {
        const res = await f(`${o.baseUrl.replace(/\/+$/, '')}/v1/stream`, {
          headers: { authorization: `Bearer ${await o.token()}`, accept: 'text/event-stream', ...(o.tenantId ? { 'x-sv8-tenant-id': o.tenantId } : {}) },
          signal: abort.signal, redirect: 'error',
        });
        if (!res.ok || !res.body) throw new Error(`stream HTTP ${res.status}`);
        connected = true;
        backoff = 500;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let cut: number;
          while ((cut = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, cut);
            buf = buf.slice(cut + 2);
            let event = 'message';
            let data = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('data:')) data += line.slice(5).trim();
            }
            if (event === 'resync') o.onSignal({ kind: 'resync' });
            else if (event === 'signal') {
              try { o.onSignal(JSON.parse(data) as SignalEvent); } catch { /* ignore malformed */ }
            }
          }
        }
      } catch (err) {
        if (!stopped) o.log?.('signal stream disconnected', { error: String(err).slice(0, 200) });
      } finally {
        connected = false;
      }
      if (stopped) break;
      await sleep(backoff + Math.floor(Math.random() * backoff));
      backoff = Math.min(backoff * 2, o.maxBackoffMs ?? 30_000);
    }
  })();
  return {
    stop() { stopped = true; abort?.abort(); },
    get connected() { return connected; },
  };
}

/**
 * Turns signals into work: for each (tenant, kind) the handler runs single-flight, and a signal
 * that arrives while it runs schedules exactly one more run. `resync` and the periodic sweep run
 * every handler for every tenant. Results get one delayed re-check, because a result can become
 * visible slightly after its signal.
 */
export function driveFromSignals(o: {
  baseUrl: string;
  token: () => Promise<string>;
  tenantId?: string;
  /** Tenants to check on resync and on each sweep. */
  tenants: () => Iterable<string>;
  on: Partial<Record<SignalKind, (tenantId: string) => Promise<unknown>>>;
  sweepMs?: number;
  recheckMs?: number;
  fetcher?: typeof fetch;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}): { stop(): Promise<void>; readonly connected: boolean; kick(kind: SignalKind | 'resync', tenantId?: string): void } {
  const state = new Map<string, { running: Promise<void> | undefined; again: boolean }>();
  let stopped = false;
  const all = new Set<Promise<void>>();

  const run = (kind: SignalKind, tenantId: string, recheck = true) => {
    const handler = o.on[kind];
    if (!handler || stopped) return;
    if (kind === 'results' && recheck) setTimeout(() => { if (!stopped) run('results', tenantId, false); }, o.recheckMs ?? 1_000).unref?.();
    const key = `${kind}\0${tenantId}`;
    const s = state.get(key) ?? { running: undefined, again: false };
    state.set(key, s);
    if (s.running) { s.again = true; return; }
    const p = (async () => {
      do {
        s.again = false;
        try { await handler(tenantId); } catch (err) { o.log?.('signal handler failed', { kind, tenantId, error: String(err).slice(0, 200) }); }
      } while (s.again && !stopped);
    })().finally(() => { s.running = undefined; all.delete(p); });
    s.running = p;
    all.add(p);
  };
  const sweep = () => { for (const t of o.tenants()) for (const k of Object.keys(o.on) as SignalKind[]) run(k, t, false); };
  const kick = (kind: SignalKind | 'resync', tenantId?: string) => {
    if (kind === 'resync' || !tenantId) sweep();
    else run(kind, tenantId);
  };

  const listener = listenForSignals({
    baseUrl: o.baseUrl, token: o.token, ...(o.tenantId ? { tenantId: o.tenantId } : {}), ...(o.fetcher ? { fetcher: o.fetcher } : {}), ...(o.log ? { log: o.log } : {}),
    onSignal: (s) => kick(s.kind, s.tenant_id),
  });
  const timer = setInterval(sweep, o.sweepMs ?? 60_000);
  timer.unref?.();
  return {
    get connected() { return listener.connected; },
    kick,
    async stop() {
      stopped = true;
      clearInterval(timer);
      listener.stop();
      await Promise.all([...all]);
    },
  };
}
