/**
 * The shared AgenticOS chat's host backend on Support's own workspace address, under /agenticos-chat/v1 (owner platform
 * rule 4; docsv8 standards/agenticos-chat-embed-v1.md, section 4). Modelled on CollectionsV8's src/mildred/agenticos-chat.ts
 * and TasksV8's src/agenticos-chat, the proven examples.
 *
 * Every route needs Support's verified Runtime session (authorizeRuntimeSupportRequest: signed cookie on the tenant host,
 * a current Registry membership with Support access). Writes also need this session's CSRF token from a same-origin page,
 * and support:manage or support:read may both ask (asking changes no Support data). Tenant, account and member come only
 * from the session, never the body. Turns are private to the member (migration 020, forced RLS).
 *
 * The chat lists only Support's own lead, exactly as Registry holds her for this workspace. She answers through her own
 * Forge Gateway hire (the same path as her Agent Messaging answers: src/lib/sophia-messaging/start.ts), so every answer is
 * metered on the workspace's shared credits by Forge. Logs carry route, state and codes only: never a question or answer.
 */
import { extractNarrative, isBudgetExhausted } from "@/lib/agentic-runtime/gateway/completion";
import type { ForgeGateway } from "@/lib/agentic-runtime/gateway/forge-gateway";
import type { buildSupportIntelligenceContext } from "@/lib/chat/support-intelligence-context";
import { buildSophiaMessages, sanitizeSophiaAnswer } from "@/lib/sophia-messaging/answer";
import { SOPHIA_MODEL_FEATURE, SOPHIA_MODEL_MAX_TOKENS } from "@/lib/sophia-messaging/hire";
import type { SupportWorkforce, SupportEmployee } from "@/lib/workforce/registry-workforce";
import { SUPPORT_LEAD } from "@/lib/workforce/support-lead";
import type { SophiaHire, SophiaHireScope } from "@/lib/workforce/sophia-hire";
import { UUID_PATTERN, type ChatScope, type ChatTurnStore, type StoredTurn } from "./store";

export const AGENTICOS_CHAT_BASE = "/agenticos-chat/v1";
export const CHAT_HISTORY_LIMIT = 20;
export const CHAT_MAX_TEXT = 4000;
/** A turn still "sent" after this long was interrupted (the process stopped mid-answer). */
export const STALE_TURN_MS = 2 * 60_000;
/** /changes also returns turns changed this recently, so a late commit is never missed. */
const CHANGES_OVERLAP_MS = 30_000;
const CLIENT_TURN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const DECISION_ROUTE = /^\/proposals\/([^/]+)\/decision$/;

/** Who is asking, as authorizeRuntimeSupportRequest verified them. */
export interface ChatActor {
  accountId: string;
  /** Registry tenant. */
  registryTenantId: string;
  /** Native Support workspace (tenant_…). */
  workspaceId: string;
  tenantDomain: string;
  subject: string;
  owner: boolean;
  /** The tenant's Runtime workspace URL from the hand-off, when it carried one. */
  runtimeUrl: string | null;
}

export interface ChatLimits { openPerMember: number; perMemberPerMinute: number; perTenantPerMinute: number }

/** Standard section 4.6 defaults; the tenant limit is configuration with 60 when unset, never a higher fallback. */
export function readChatLimits(env: Readonly<Record<string, string | undefined>> = process.env): ChatLimits {
  const raw = env.SUPPORTV8_SHARED_CHAT_TENANT_TURNS_PER_MINUTE?.trim();
  const n = raw ? Number(raw) : 60;
  return { openPerMember: 3, perMemberPerMinute: 10, perTenantPerMinute: Number.isInteger(n) && n > 0 ? n : 60 };
}

export interface ChatDependencies {
  store: ChatTurnStore;
  workforce(scope: { accountId: string; tenantId: string }): Promise<SupportWorkforce>;
  /** Sophia's active Forge hire; null when not hired; throws when Registry or Forge cannot be read. Null deps: no model client. */
  hire: ((scope: SophiaHireScope) => Promise<SophiaHire | null>) | null;
  forge: Pick<ForgeGateway, "complete"> | null;
  context: typeof buildSupportIntelligenceContext;
  limits?: ChatLimits;
  now?: () => Date;
  /** Runs an answer after the response (default: in this process, unawaited). Tests collect the work. */
  schedule?: (work: () => Promise<void>) => void;
  log?: (event: Record<string, string | number | boolean | null>) => void;
}

const defaultLog = (event: Record<string, string | number | boolean | null>) =>
  console.log(JSON.stringify({ component: "agenticos-chat", ...event }));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
});
const fail = (status: number, error: string, headers: Record<string, string> = {}) => json({ error }, status, headers);

const scopeOf = (actor: ChatActor): ChatScope => ({ tenantId: actor.workspaceId, subject: actor.subject });

function runtimeLink(actor: ChatActor, path: string): string | null {
  if (!actor.runtimeUrl) return null;
  try {
    return new URL(`${new URL(actor.runtimeUrl).pathname}${path}`, actor.runtimeUrl).toString();
  } catch {
    return null;
  }
}

function links(actor: ChatActor) {
  return { employees: "/?tab=workforce", runtimeChat: runtimeLink(actor, "/chat"), billing: runtimeLink(actor, "/settings/credits") };
}

const chatEmployee = (e: SupportEmployee, status: "active" | "paused") =>
  ({ handle: e.handle, name: e.name, role: e.role, lead: true, portraitUrl: e.portraitUrl, status });

type Selection =
  | { ok: true; lead: SupportEmployee }
  | { ok: false; state: "paused"; lead: SupportEmployee }
  | { ok: false; state: "not_set_up" | "unavailable" };

/** Support's lead as Registry holds her here, and whether the chat can reach her at all. */
async function selectLead(actor: ChatActor, deps: ChatDependencies): Promise<Selection> {
  if (!deps.hire || !deps.forge) return { ok: false, state: "unavailable" };
  const workforce = await deps.workforce({ accountId: actor.accountId, tenantId: actor.registryTenantId }).catch(() => null);
  if (!workforce || workforce.state !== "ready") return { ok: false, state: "unavailable" };
  const lead = workforce.employees.find((e) => e.lead && e.handle === SUPPORT_LEAD.handle);
  if (!lead || lead.status === "setting_up") return { ok: false, state: "not_set_up" };
  return lead.status === "active" ? { ok: true, lead } : { ok: false, state: "paused", lead };
}

/** A stored turn as the shared chat reads it (package ChatTurn). */
export function chatTurn(turn: StoredTurn, now: number) {
  const base = { id: turn.id, clientTurnId: turn.clientTurnId, recipient: turn.recipient, text: turn.text, createdAt: turn.createdAt };
  if (turn.state === "answered" && turn.answer !== null) {
    return { ...base, state: "answered" as const, reason: null,
      answer: { text: turn.answer, createdAt: turn.answeredAt ?? turn.updatedAt, sources: [], proposals: [] } };
  }
  if (turn.state === "sent" && Date.parse(turn.createdAt) >= now - STALE_TURN_MS) {
    return { ...base, state: "sent" as const, reason: null, answer: null };
  }
  return { ...base, state: "not_answered" as const, reason: turn.reason ?? ("timed_out" as const), answer: null };
}

async function state(actor: ChatActor, deps: ChatDependencies) {
  const base = { viewer: { owner: actor.owner }, links: links(actor), setupEmployee: null };
  const selection = await selectLead(actor, deps);
  if (selection.ok) return { ...base, state: "ready", reason: null, employees: [chatEmployee(selection.lead, "active")] };
  if (selection.state === "paused") return { ...base, state: "paused", reason: null, employees: [chatEmployee(selection.lead, "paused")] };
  if (selection.state === "not_set_up") {
    return { ...base, state: "not_set_up", reason: null, employees: [], setupEmployee: {
      handle: SUPPORT_LEAD.handle, name: SUPPORT_LEAD.name, role: SUPPORT_LEAD.role, portraitUrl: null } };
  }
  return { ...base, state: "unavailable", reason: "service_unavailable", employees: [] };
}

/** Answers one stored turn through Sophia's own Forge hire; every outcome is written back to the turn. */
export async function answerTurn(actor: ChatActor, turn: StoredTurn, deps: ChatDependencies): Promise<void> {
  const log = deps.log ?? defaultLog;
  const scope = scopeOf(actor);
  const finish = async (result: { answer: string } | { reason: "not_hired" | "could_not_answer" }, code: string) => {
    await deps.store.finishTurn(scope, turn.id, result);
    log({ event: "agenticos_chat.turn_finished", tenantId: actor.workspaceId, turnId: turn.id, code });
  };
  try {
    if (!deps.hire || !deps.forge) return await finish({ reason: "could_not_answer" }, "model_unconfigured");
    const hire = await deps.hire({ accountId: actor.accountId, tenantId: actor.registryTenantId, tenantDomain: actor.tenantDomain });
    if (!hire) return await finish({ reason: "not_hired" }, "not_hired");
    // Forge derives `exhausted` for every funding mode. `remaining` is the hire's own allowance only: a hire
    // paid from the workspace's shared credits (account_pool) always reads 0 there while it can still answer.
    if (hire.hire.budget.exhausted) return await finish({ reason: "could_not_answer" }, "no_credits");
    const context = await deps.context(actor.workspaceId, turn.text);
    const now = (deps.now ?? (() => new Date()))();
    const completion = await deps.forge.complete(actor.tenantDomain, {
      instanceId: hire.instanceId, feature: SOPHIA_MODEL_FEATURE, maxTokens: SOPHIA_MODEL_MAX_TOKENS,
      messages: buildSophiaMessages(context.prompt, turn.text, now),
    });
    if (!completion) return await finish({ reason: "could_not_answer" }, "model_unavailable");
    if (isBudgetExhausted(completion)) return await finish({ reason: "could_not_answer" }, "no_credits");
    const raw = extractNarrative(completion).trim();
    const answer = sanitizeSophiaAnswer(raw === "Task complete." ? "" : raw);
    if (!answer) return await finish({ reason: "could_not_answer" }, "empty_answer");
    await finish({ answer }, "answered");
  } catch {
    await deps.store.finishTurn(scope, turn.id, { reason: "could_not_answer" }).catch(() => undefined);
    log({ event: "agenticos_chat.turn_finished", tenantId: actor.workspaceId, turnId: turn.id, code: "error" });
  }
}

/** POST /turns (standard section 4.2): checked, limited, stored, then answered after the response. */
async function submit(actor: ChatActor, body: Record<string, unknown>, deps: ChatDependencies): Promise<Response> {
  const log = deps.log ?? defaultLog;
  const refuse = (status: number, error: string, code: string, headers: Record<string, string> = {}) => {
    log({ event: "agenticos_chat.turn_refused", tenantId: actor.workspaceId, status, code });
    return fail(status, error, headers);
  };
  const keys = Object.keys(body).sort().join(",");
  const { clientTurnId, recipient, text } = body;
  if (keys !== "clientTurnId,recipient,text" || typeof clientTurnId !== "string" || !CLIENT_TURN_ID.test(clientTurnId)
    || typeof recipient !== "string" || typeof text !== "string" || text.length < 1 || text.length > CHAT_MAX_TEXT
    || !text.trim() || text.includes("\u0000")) {
    return fail(400, "invalid_request");
  }
  const selection = await selectLead(actor, deps);
  if (!selection.ok) {
    if (selection.state === "unavailable") return refuse(503, "chat_unavailable", "unavailable");
    if (selection.state === "paused" && recipient === selection.lead.handle) return refuse(409, "employee_paused", "employee_paused");
    return refuse(404, "not_found", "recipient_not_listed");
  }
  if (recipient !== selection.lead.handle) return refuse(404, "not_found", "recipient_not_listed");

  const scope = scopeOf(actor);
  const now = (deps.now ?? (() => new Date()))();
  const limits = deps.limits ?? readChatLimits();
  const counts = await deps.store.turnCounts(scope, new Date(now.getTime() - 60_000).toISOString());
  const overOpen = counts.open >= limits.openPerMember;
  if (overOpen || counts.memberRecent >= limits.perMemberPerMinute || counts.tenantRecent >= limits.perTenantPerMinute) {
    return refuse(429, "rate_limited", "rate_limited", { "retry-after": overOpen ? "15" : "60" });
  }
  const begun = await deps.store.beginTurn(scope, { clientTurnId, recipient, text });
  if (begun.outcome === "conflict") return refuse(409, "client_turn_conflict", "client_turn_conflict");
  if (begun.outcome === "started") {
    const work = () => answerTurn(actor, begun.turn, deps);
    (deps.schedule ?? ((run) => { void run().catch(() => undefined); }))(work);
    log({ event: "agenticos_chat.turn_stored", tenantId: actor.workspaceId, turnId: begun.turn.id });
  }
  return json({ turn: chatTurn(begun.turn, now.getTime()) }, 202);
}

/**
 * One request under /agenticos-chat/v1, for an actor already verified by the route. `writeAllowed` is the CSRF and
 * Origin check (see csrf.ts); `body` is the parsed JSON body of a POST, or null when it was not a JSON object.
 */
export async function handleChatRequest(
  request: Request, actor: ChatActor, writeAllowed: boolean, body: Record<string, unknown> | null, deps: ChatDependencies,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== AGENTICOS_CHAT_BASE && !url.pathname.startsWith(`${AGENTICOS_CHAT_BASE}/`)) return fail(404, "not_found");
  const route = url.pathname.slice(AGENTICOS_CHAT_BASE.length);
  const method = request.method;
  const scope = scopeOf(actor);
  const now = () => (deps.now ?? (() => new Date()))();
  const log = deps.log ?? defaultLog;

  try {
    if (route === "/state") {
      if (method !== "GET") return fail(405, "method_not_allowed");
      const result = await state(actor, deps);
      log({ event: "agenticos_chat.state", tenantId: actor.workspaceId, state: result.state });
      return json(result);
    }

    if (route === "/history") {
      if (method !== "GET") return fail(405, "method_not_allowed");
      const rawLimit = url.searchParams.get("limit");
      const limit = rawLimit === null ? CHAT_HISTORY_LIMIT : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1) return fail(400, "invalid_request");
      const before = url.searchParams.get("before");
      if (before !== null && !UUID_PATTERN.test(before)) return fail(404, "not_found");
      const at = now();
      await deps.store.closeStaleTurns(scope, new Date(at.getTime() - STALE_TURN_MS).toISOString());
      const page = await deps.store.historyPage(scope, before, Math.min(CHAT_HISTORY_LIMIT, limit));
      if (!page) return fail(404, "not_found");
      return json({
        turns: page.turns.map((t) => chatTurn(t, at.getTime())),
        nextBefore: page.more ? page.turns.at(-1)?.id ?? null : null,
        cursor: String(at.getTime()),
      });
    }

    if (route === "/changes") {
      if (method !== "GET") return fail(405, "method_not_allowed");
      const after = url.searchParams.get("after");
      const n = after === null || after === "" ? 0 : Number(after);
      if (!Number.isSafeInteger(n) || n < 0) return fail(400, "invalid_request");
      const at = now();
      await deps.store.closeStaleTurns(scope, new Date(at.getTime() - STALE_TURN_MS).toISOString());
      const turns = await deps.store.changedSince(scope, new Date(Math.max(0, n - CHANGES_OVERLAP_MS)).toISOString());
      return json({ turns: turns.map((t) => chatTurn(t, at.getTime())), cursor: String(Math.max(n, at.getTime())) });
    }

    if (route === "/turns") {
      if (method !== "POST") return fail(405, "method_not_allowed");
      if (!writeAllowed) return fail(403, "forbidden");
      if (!body) return fail(400, "invalid_request");
      return await submit(actor, body, deps);
    }

    if (DECISION_ROUTE.test(route)) {
      if (method !== "POST") return fail(405, "method_not_allowed");
      if (!writeAllowed) return fail(403, "forbidden");
      // Support's chat makes no proposals yet, so there is never one to decide.
      return fail(404, "not_found");
    }
  } catch {
    log({ event: "agenticos_chat.unavailable", tenantId: actor.workspaceId, route });
    if (route === "/state") {
      return json({ viewer: { owner: actor.owner }, links: links(actor), setupEmployee: null,
        state: "unavailable", reason: "service_unavailable", employees: [] });
    }
    return fail(503, "chat_unavailable");
  }

  return fail(404, "not_found");
}
