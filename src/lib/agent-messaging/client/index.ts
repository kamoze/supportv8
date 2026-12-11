// Agent Messaging client. Self-contained (fetch only, no imports from the service) so apps can vendor
// this one file. An app holds ONE outbound signal connection (listenForSignals) and reads its inboxes
// when signalled; it never exposes an endpoint. Delivery is at-least-once: handlers must be
// idempotent on message.id, and acknowledge only after handling.

export type MessageKind = 'text' | 'question' | 'answer' | 'update' | 'context';
export interface WorkRef { job_id: string; dispatch_id?: string }
export interface Message {
  id: string; conversation_id: string; conversation_seq: number; from: string; to: string[];
  kind: MessageKind; body: Record<string, unknown>; in_reply_to: string | null; work_ref: WorkRef | null; created_at: string;
}
export interface InboxItem { seq: number; recipient: string; via_topic: string | null; message: Message }

export interface SendInput {
  from: string; to: string[]; kind: MessageKind; body: Record<string, unknown>;
  /** Required. Reusing a key with the same content replays the original; different content is a conflict. */
  idempotencyKey: string;
  conversation_id?: string; subject?: string; in_reply_to?: string; work_ref?: WorkRef;
}

export interface ClientOptions {
  baseUrl: string;
  token: () => Promise<string>;
  /** Service mode: the tenant this client acts in (sent as X-SV8-Tenant-Id). */
  tenantId?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

export class AgentMessagingError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable: boolean) { super(message); }
}

export const address = {
  installation: (installationId: string) => `installation:${installationId}`,
  agent: (installationId: string, agent: string) => `agent:${installationId}/${agent}`,
  topic: (name: string) => `topic:${name}`,
};

export class AgentMessagingClient {
  private readonly base: string;
  private readonly fetcher: typeof fetch;
  constructor(private readonly o: ClientOptions) {
    this.base = o.baseUrl.replace(/\/+$/, '');
    this.fetcher = o.fetcher ?? fetch;
  }

  get tenantId(): string | undefined { return this.o.tenantId; }

  private async call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await this.fetcher(this.base + path, {
      method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000),
      headers: {
        authorization: `Bearer ${await this.o.token()}`, ...(this.o.tenantId ? { 'x-sv8-tenant-id': this.o.tenantId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const parsed = text ? (() => { try { return JSON.parse(text); } catch { return undefined; } })() : undefined;
    if (!res.ok) {
      const p = (parsed ?? {}) as { code?: string; detail?: string; retryable?: boolean };
      throw new AgentMessagingError(res.status, p.code ?? 'http_error', p.detail ?? `HTTP ${res.status}`, p.retryable ?? res.status >= 500);
    }
    return parsed as T;
  }

  send(input: SendInput): Promise<{ message: Message; deliveries: number; replayed: boolean }> {
    const { idempotencyKey, ...body } = input;
    return this.call('POST', '/v1/messages', body, { 'idempotency-key': idempotencyKey });
  }

  /** Unacknowledged messages to one of this installation's addresses, oldest first. */
  inbox(addr: string, opts: { after?: number; limit?: number } = {}): Promise<{ items: InboxItem[]; next_after: number }> {
    const q = new URLSearchParams({ address: addr, after: String(opts.after ?? 0), limit: String(opts.limit ?? 50) });
    return this.call('GET', `/v1/inbox?${q}`);
  }

  ack(addr: string, throughSeq: number): Promise<{ acknowledged: number }> {
    return this.call('POST', '/v1/inbox/ack', { address: addr, through_seq: throughSeq });
  }

  conversation(id: string, opts: { after?: number; limit?: number } = {}): Promise<{ conversation_id: string; subject: string | null; messages: Message[] }> {
    const q = new URLSearchParams({ after: String(opts.after ?? 0), limit: String(opts.limit ?? 50) });
    return this.call('GET', `/v1/conversations/${encodeURIComponent(id)}/messages?${q}`);
  }

  subscribe(topic: string, subscriber: string) { return this.call<{ subscribed: boolean }>('PUT', '/v1/subscriptions', { topic, subscriber }); }
  unsubscribe(topic: string, subscriber: string) { return this.call<{ subscribed: boolean }>('DELETE', '/v1/subscriptions', { topic, subscriber }); }
  subscriptions() { return this.call<{ subscriptions: { topic: string; subscriber: string }[] }>('GET', '/v1/subscriptions'); }
}

/**
 * Reads an address's inbox until empty: handles each item in order and acknowledges after each page.
 * A handler error stops the drain without acknowledging that item, so it is delivered again.
 */
export async function drainInbox(client: AgentMessagingClient, addr: string, handle: (item: InboxItem) => Promise<void>, opts: { limit?: number } = {}): Promise<number> {
  let after = 0, handled = 0;
  for (;;) {
    const page = await client.inbox(addr, { after, ...(opts.limit ? { limit: opts.limit } : {}) });
    if (!page.items.length) return handled;
    let last = 0;
    try {
      for (const item of page.items) { await handle(item); last = item.seq; handled++; }
    } finally {
      if (last) await client.ack(addr, last);
    }
    after = page.next_after;
  }
}

export interface StreamEvent { type: 'resync' | 'message'; tenant_id?: string; installation_id?: string; seq?: number }

/**
 * Holds one outbound server-sent-events connection and reconnects with backoff. A `resync` is emitted
 * on every (re)connect: the app should drain its inboxes then, because signals may have been missed.
 */
export function listenForSignals(o: { baseUrl: string; token: () => Promise<string>; tenantId?: string; fetcher?: typeof fetch;
  onEvent: (e: StreamEvent) => void; signal?: AbortSignal; maxBackoffMs?: number; log?: (m: string, e?: unknown) => void }): Promise<void> {
  const f = o.fetcher ?? fetch, base = o.baseUrl.replace(/\/+$/, '');
  const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); o.signal?.addEventListener('abort', () => { clearTimeout(t); r(); }); });
  return (async () => {
    let backoff = 500;
    while (!o.signal?.aborted) {
      try {
        const res = await f(`${base}/v1/stream`, { headers: { authorization: `Bearer ${await o.token()}`, accept: 'text/event-stream',
          ...(o.tenantId ? { 'x-sv8-tenant-id': o.tenantId } : {}) }, ...(o.signal ? { signal: o.signal } : {}) });
        if (!res.ok || !res.body) throw new Error(`stream_http_${res.status}`);
        backoff = 500;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, i); buf = buf.slice(i + 2);
            let event = '', data = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('event: ')) event = line.slice(7);
              else if (line.startsWith('data: ')) data += line.slice(6);
            }
            if (event === 'resync') o.onEvent({ type: 'resync' });
            else if (event === 'message') { try { o.onEvent({ type: 'message', ...JSON.parse(data) }); } catch { /* ignore */ } }
          }
        }
      } catch (e) {
        if (o.signal?.aborted) break;
        o.log?.('agent_messaging.stream_error', e);
      }
      await sleep(backoff);
      backoff = Math.min(backoff * 2, o.maxBackoffMs ?? 30_000);
    }
  })();
}

/**
 * Signal-driven inbox handling for one app across tenants: one stream, then per (tenant, address) a
 * single-flight drain on each signal, every resync and a slow safety sweep.
 */
export function driveInboxes(o: {
  baseUrl: string; token: () => Promise<string>; fetcher?: typeof fetch;
  /** The inboxes this app reads: per tenant, a client and the addresses it owns. */
  inboxes: () => Promise<{ client: AgentMessagingClient; installationId: string; addresses: string[] }[]>;
  handle: (tenantId: string, item: InboxItem) => Promise<void>;
  sweepMs?: number; signal?: AbortSignal; log?: (m: string, e?: unknown) => void;
}): { done: Promise<void>; kick: (tenantId?: string) => void } {
  const running = new Map<string, Promise<void>>(), again = new Set<string>();
  const drain = (client: AgentMessagingClient, addr: string) => {
    const tenant = client.tenantId ?? '', k = `${tenant}\0${addr}`;
    if (running.has(k)) { again.add(k); return; }
    const run = (async () => {
      do {
        again.delete(k);
        await drainInbox(client, addr, (item) => o.handle(tenant, item)).catch((e) => o.log?.('agent_messaging.drain_failed', e));
      } while (again.has(k));
    })().finally(() => running.delete(k));
    running.set(k, run);
  };
  const kick = (tenantId?: string, installationId?: string) => {
    void o.inboxes().then((list) => {
      for (const b of list) {
        if (tenantId && b.client.tenantId !== tenantId) continue;
        if (installationId && b.installationId !== installationId) continue;
        for (const addr of b.addresses) drain(b.client, addr);
      }
    }).catch((e) => o.log?.('agent_messaging.inboxes_failed', e));
  };
  const sweep = setInterval(() => kick(), o.sweepMs ?? 60_000);
  o.signal?.addEventListener('abort', () => clearInterval(sweep));
  const done = listenForSignals({ baseUrl: o.baseUrl, token: o.token, ...(o.fetcher ? { fetcher: o.fetcher } : {}), ...(o.signal ? { signal: o.signal } : {}),
    ...(o.log ? { log: o.log } : {}), onEvent: (e) => (e.type === 'resync' ? kick() : kick(e.tenant_id, e.installation_id)) })
    .finally(() => clearInterval(sweep));
  return { done, kick: (t?: string) => kick(t) };
}
