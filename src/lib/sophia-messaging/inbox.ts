/**
 * Sophia's Agent Messaging inbox: one outbound signal connection for every tenant Support is installed in (Support exposes
 * no endpoint), reading agent:<support installation>/sophia when signalled, on every reconnect and on a slow sweep. The same
 * shape as TaskV8's Dexter inbox (servicev8-tasks src/integrations/agent-messaging.ts, docs/agent-messaging.md item 4).
 *
 * Only a kind=question from Runtime chat in the same tenant (agent:vrt.runtime.<tenant>/chat) with 1 to 4000 characters is
 * queued, once per (tenant, message id). Anything else is acknowledged and dropped with a log event
 * agent_messaging.sophia_dropped.<reason>. A message is acknowledged only after it is handled, so a storage failure is
 * delivered again. Messages never cause effects, and logs never carry question or answer text.
 */
import {
  AgentMessagingClient,
  AgentMessagingError,
  address,
  drainInbox,
  listenForSignals,
  type InboxItem,
} from '@/lib/agent-messaging/client';
import { SOPHIA_HANDLE } from './staff-question';
import { questionDigest, type AnswerJobQueue } from './jobs';

/** Runtime closes an unanswered employee question after 15 minutes; the job never outlives it. */
export const SOPHIA_ANSWER_DEADLINE_MS = 15 * 60_000;
const MAX_TEXT = 4_000;
const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const INSTALLATIONS_REFRESH_MS = 30_000;

/** Runtime chat's Agent Messaging address in a tenant (servicev8-agentic-runtime src/lib/agent-messaging/config.ts). */
export const runtimeChatAddress = (tenantId: string) => address.agent(`vrt.runtime.${tenantId}`, 'chat');
export const sophiaAddress = (installationId: string) => address.agent(installationId, SOPHIA_HANDLE);

export type SophiaDropReason = 'not_question' | 'invalid_message_id' | 'wrong_recipient' | 'wrong_sender' | 'invalid_text' | 'empty_text' | 'text_too_long' | 'malformed';

type Log = (event: string, fields?: Record<string, string | number | boolean>) => void;

export interface SophiaInboxDeps {
  baseUrl: string;
  /** Agent Messaging token (supportv8-agent-messaging, scope agent-messaging:call). */
  token: () => Promise<string>;
  jobs: AnswerJobQueue;
  /** Optional seed of where Support is installed (tenant → installation); the signal stream is the authority. */
  installations?: () => Promise<{ tenant_id: string; installation_id: string }[]>;
  fetcher?: typeof fetch;
  log?: Log;
  now?: () => number;
}

export class SophiaInbox {
  private readonly clients = new Map<string, AgentMessagingClient>();
  private readonly installed = new Map<string, string>();
  private listedAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly d: SophiaInboxDeps) {}

  private log(event: string, fields?: Record<string, string | number | boolean>): void {
    try { (this.d.log ?? ((e, f) => console.log(JSON.stringify({ event: e, component: 'sophia-messaging', ...(f ?? {}) }))))(event, fields); }
    catch { /* logging never affects a message */ }
  }

  private client(tenantId: string): AgentMessagingClient {
    let c = this.clients.get(tenantId);
    if (!c) {
      c = new AgentMessagingClient({ baseUrl: this.d.baseUrl, token: this.d.token, tenantId, ...(this.d.fetcher ? { fetcher: this.d.fetcher } : {}) });
      this.clients.set(tenantId, c);
    }
    return c;
  }

  /** Refreshes the tenant → installation map from the optional listing, at most every 30 seconds. */
  private async refreshInstallations(now = (this.d.now ?? Date.now)()): Promise<void> {
    if (!this.d.installations || now - this.listedAt < INSTALLATIONS_REFRESH_MS) return;
    this.listedAt = now;
    try {
      for (const i of await this.d.installations()) if (!this.installed.has(i.tenant_id)) this.installed.set(i.tenant_id, i.installation_id);
    } catch {
      this.log('agent_messaging.installations_failed');
    }
  }

  /** Support's installation id in this tenant, once learned. */
  installationFor(tenantId: string): string | undefined { return this.installed.get(tenantId); }

  /** Records an installation (from a signal, or a test). */
  learn(tenantId: string, installationId: string): void { this.installed.set(tenantId, installationId); }

  /** Why a delivery to the Sophia address cannot be queued, or undefined when it can. Never throws. */
  dropReason(tenantId: string, recipient: string, item: InboxItem): SophiaDropReason | undefined {
    try {
      const m = item?.message;
      if (!m || m.kind !== 'question') return 'not_question';
      if (typeof m.id !== 'string' || !ID.test(m.id)) return 'invalid_message_id';
      if (item.recipient !== recipient) return 'wrong_recipient';
      if (m.from !== runtimeChatAddress(tenantId)) return 'wrong_sender';
      const raw: unknown = m.body?.text;
      if (typeof raw !== 'string') return 'invalid_text';
      // Postgres text cannot hold NUL: storing it would fail on every redelivery and block this tenant's inbox.
      if (raw.includes('\u0000')) return 'invalid_text';
      if (!raw.trim()) return 'empty_text';
      if (raw.length > MAX_TEXT) return 'text_too_long';
      return undefined;
    } catch {
      return 'malformed';
    }
  }

  /**
   * Queues a question for Sophia as an answer job. A bad message never throws (that would hold up the tenant's inbox);
   * a storage failure does, so the delivery is read again.
   */
  async receive(tenantId: string, recipient: string, item: InboxItem): Promise<void> {
    const reason = this.dropReason(tenantId, recipient, item);
    if (reason) { this.log(`agent_messaging.sophia_dropped.${reason}`, { tenantId }); return; }
    const m = item.message, text = m.body.text as string;
    const receivedAt = (this.d.now ?? Date.now)();
    const queued = await this.d.jobs.enqueue({
      tenantId, messageId: m.id, senderAddress: m.from, recipientAddress: recipient, questionText: text, questionDigest: questionDigest(text),
      receivedAt: new Date(receivedAt).toISOString(), deadlineAt: new Date(receivedAt + SOPHIA_ANSWER_DEADLINE_MS).toISOString(),
    });
    this.log(queued ? 'sophia.question_queued' : 'sophia.question_replayed', { tenantId, messageId: m.id });
  }

  /** Reads this tenant's Sophia inbox until empty. Returns how many deliveries were handled. */
  async drain(tenantId: string): Promise<number> {
    const installationId = this.installed.get(tenantId);
    if (!installationId) return 0;
    const recipient = sophiaAddress(installationId);
    return drainInbox(this.client(tenantId), recipient, (item) => this.receive(tenantId, recipient, item));
  }

  /**
   * Holds one outbound connection to Agent Messaging and drains a tenant when signalled, on every (re)connect and on a
   * slow sweep. Each tenant drains single-flight. `afterDrain` is called (not awaited) after each drain.
   */
  listen(opts: { sweepMs?: number; afterDrain?: (tenantId: string) => void } = {}): { stop(): Promise<void> } {
    const abort = new AbortController();
    const running = new Map<string, Promise<void>>(), again = new Set<string>();
    const drain = (tenantId: string): Promise<void> => {
      const current = running.get(tenantId);
      if (current) { again.add(tenantId); return current; }
      const run = (async () => {
        do {
          again.delete(tenantId);
          await this.drain(tenantId).catch(() => this.log('agent_messaging.drain_failed', { tenantId }));
          if (opts.afterDrain) {
            try { opts.afterDrain(tenantId); } catch { this.log('agent_messaging.after_drain_failed', { tenantId }); }
          }
        } while (again.has(tenantId) && !abort.signal.aborted);
      })().finally(() => running.delete(tenantId));
      running.set(tenantId, run);
      return run;
    };
    const all = async () => {
      await this.refreshInstallations();
      await Promise.all([...this.installed.keys()].map(drain));
    };
    const sweep = setInterval(() => { void all(); }, opts.sweepMs ?? 60_000);
    (sweep as { unref?: () => void }).unref?.();
    const done = listenForSignals({
      baseUrl: this.d.baseUrl, token: this.d.token, signal: abort.signal, log: (m) => this.log(m),
      ...(this.d.fetcher ? { fetcher: this.d.fetcher } : {}),
      onEvent: (e) => {
        if (e.type === 'resync' || !e.tenant_id || !e.installation_id) { void all(); return; }
        // The stream is scoped to Support's own installations, so a signal is the authority on them.
        this.installed.set(e.tenant_id, e.installation_id);
        void drain(e.tenant_id);
      },
    });
    return { stop: async () => { abort.abort(); clearInterval(sweep); await done; await Promise.all(running.values()); } };
  }

  /**
   * Sends Sophia's reply: kind=answer in_reply_to the question, from the Sophia address it was asked on to the asker, with
   * Idempotency-Key support-answer:<question message id>. A replay, or a conflict on that key (a reply to this question
   * already went out), counts as sent. Any other failure throws.
   */
  async sendReply(input: { tenantId: string; messageId: string; from: string; to: string; text: string }): Promise<{ replayed: boolean }> {
    try {
      const sent = await this.client(input.tenantId).send({
        from: input.from, to: [input.to], kind: 'answer', body: { text: input.text }, in_reply_to: input.messageId,
        idempotencyKey: `support-answer:${input.messageId}`,
      });
      return { replayed: sent.replayed };
    } catch (e) {
      if (e instanceof AgentMessagingError && e.status === 409 && e.code === 'idempotency_conflict') return { replayed: true };
      throw e;
    }
  }
}
