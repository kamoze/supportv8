// Owner platform rule 4: Support shows the one shared AgenticOS chat, with Support's own lead only, answered through
// Forge Gateway on her own hire (shared credits). Host backend contract: docsv8 standards/agenticos-chat-embed-v1.md, s.4.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { chatCsrfToken, chatWriteAllowed } from "@/lib/agenticos-chat/csrf";
import { answerTurn, handleChatRequest, type ChatActor, type ChatDependencies } from "@/lib/agenticos-chat/handler";
import type { ChatScope, ChatTurnStore, StoredTurn } from "@/lib/agenticos-chat/store";
import { activeSupportWorkforceForTesting } from "@/lib/workforce/registry-workforce";
import { RUNTIME_SUPPORT_COOKIE } from "@/lib/service-app/runtime-session";

const actor: ChatActor = {
  accountId: "acct_a", registryTenantId: "tenant_reg_a", workspaceId: "tenant_rt_a", tenantDomain: "acme",
  subject: "member-a", owner: false, runtimeUrl: "https://acme.runtime.servicev8.com/workspace/acme",
};

class MemoryStore implements ChatTurnStore {
  turns: (StoredTurn & { scope: ChatScope })[] = [];
  async turnCounts(scope: ChatScope) {
    const mine = this.turns.filter((t) => t.scope.subject === scope.subject);
    return { open: mine.filter((t) => t.state === "sent").length, memberRecent: mine.length, tenantRecent: this.turns.length };
  }
  async beginTurn(scope: ChatScope, input: { clientTurnId: string; recipient: string; text: string }) {
    const found = this.turns.find((t) => t.scope.subject === scope.subject && t.clientTurnId === input.clientTurnId);
    if (found) return found.text === input.text ? { outcome: "existing" as const, turn: found } : { outcome: "conflict" as const };
    const now = new Date().toISOString();
    const turn = { scope, id: `00000000-0000-4000-8000-${String(this.turns.length + 1).padStart(12, "0")}`, ...input,
      state: "sent" as const, reason: null, answer: null, answeredAt: null, createdAt: now, updatedAt: now };
    this.turns.push(turn);
    return { outcome: "started" as const, turn };
  }
  async finishTurn(_s: ChatScope, id: string, result: { answer: string } | { reason: any }) {
    const t = this.turns.find((x) => x.id === id)!;
    Object.assign(t, "answer" in result ? { state: "answered", answer: result.answer } : { state: "not_answered", reason: result.reason });
  }
  async closeStaleTurns() {}
  async historyPage(scope: ChatScope) { return { turns: this.turns.filter((t) => t.scope.subject === scope.subject).reverse(), more: false }; }
  async changedSince(scope: ChatScope) { return this.turns.filter((t) => t.scope.subject === scope.subject); }
}

const hire = { instanceId: "hire_sophia", verticalId: "runtime",
  hire: { instanceId: "hire_sophia", tenantId: "acme", status: "active", vertical: "runtime", budget: { remaining: 100, exhausted: false } } as any };

function deps(over: Partial<ChatDependencies> = {}): ChatDependencies & { work: (() => Promise<void>)[]; store: MemoryStore } {
  const work: (() => Promise<void>)[] = [];
  return {
    store: new MemoryStore(),
    workforce: async () => activeSupportWorkforceForTesting(["inst_sophia"]),
    hire: async () => hire,
    forge: { complete: vi.fn(async () => ({ text: "Two open tickets mention billing." }) as any) },
    context: vi.fn(async () => ({ prompt: "TICKETS: 2", issuesCount: 2, problemsCount: 0, trendsCount: 0 }) as any),
    schedule: (w: () => Promise<void>) => { work.push(w); },
    log: () => undefined,
    work,
    ...over,
  } as any;
}
const get = (path: string) => new Request(`https://acme.support.servicev8.com/agenticos-chat/v1${path}`);
const post = (path: string) => new Request(`https://acme.support.servicev8.com/agenticos-chat/v1${path}`, { method: "POST" });

describe("shared AgenticOS chat host backend", () => {
  it("lists only Support's lead from Registry, with runtime links, when she is active", async () => {
    const body = await (await handleChatRequest(get("/state"), actor, false, null, deps())).json();
    expect(body.state).toBe("ready");
    expect(body.employees).toEqual([expect.objectContaining({ handle: "sophia", name: "Sophia", lead: true, status: "active" })]);
    expect(body.links.billing).toBe("https://acme.runtime.servicev8.com/workspace/acme/settings/credits");
  });

  it("is not_set_up naming the lead when Registry holds no hire, and unavailable without a model client or Registry", async () => {
    const none = await (await handleChatRequest(get("/state"), actor, false, null, deps({ workforce: async () => ({ state: "ready", employees: [], lead: null }) }))).json();
    expect(none).toMatchObject({ state: "not_set_up", employees: [], setupEmployee: { handle: "sophia", name: "Sophia" } });
    const noForge = await (await handleChatRequest(get("/state"), actor, false, null, deps({ forge: null, hire: null }))).json();
    expect(noForge.state).toBe("unavailable");
    const down = await (await handleChatRequest(get("/state"), actor, false, null, deps({ workforce: async () => ({ state: "unavailable" }) }))).json();
    expect(down.state).toBe("unavailable");
  });

  it("refuses writes without this session's CSRF token, and unknown recipients", async () => {
    const d = deps();
    expect((await handleChatRequest(post("/turns"), actor, false, { clientTurnId: "c1", recipient: "sophia", text: "hi" }, d)).status).toBe(403);
    expect((await handleChatRequest(post("/turns"), actor, true, { clientTurnId: "c1", recipient: "dexter", text: "hi" }, d)).status).toBe(404);
    expect((await handleChatRequest(post("/turns"), actor, true, { clientTurnId: "c1", recipient: "sophia", text: "hi", extra: 1 }, d)).status).toBe(400);
  });

  it("stores the turn, answers it after the response on Sophia's own Forge hire, and returns it in history", async () => {
    const d = deps();
    const res = await handleChatRequest(post("/turns"), actor, true, { clientTurnId: "c1", recipient: "sophia", text: "What is open?" }, d);
    expect(res.status).toBe(202);
    expect((await res.json()).turn).toMatchObject({ state: "sent", recipient: "sophia" });
    expect(d.work).toHaveLength(1);
    await d.work[0]!();
    expect(d.forge!.complete).toHaveBeenCalledWith("acme", expect.objectContaining({ instanceId: "hire_sophia" }));
    const history = await (await handleChatRequest(get("/history"), actor, false, null, d)).json();
    expect(history.turns[0]).toMatchObject({ state: "answered", answer: { text: "Two open tickets mention billing." } });
  });

  it("does not answer without an active hire and never calls the model then", async () => {
    const d = deps({ hire: async () => null });
    await handleChatRequest(post("/turns"), actor, true, { clientTurnId: "c2", recipient: "sophia", text: "hi" }, d);
    await d.work[0]!();
    expect(d.forge!.complete).not.toHaveBeenCalled();
    expect(d.store.turns[0]).toMatchObject({ state: "not_answered", reason: "not_hired" });
  });

  it("limits a member to 3 open questions", async () => {
    const d = deps();
    for (const id of ["a", "b", "c"]) await handleChatRequest(post("/turns"), actor, true, { clientTurnId: id, recipient: "sophia", text: id }, d);
    const res = await handleChatRequest(post("/turns"), actor, true, { clientTurnId: "d", recipient: "sophia", text: "d" }, d);
    expect(res.status).toBe(429);
  });

  it("turns a failing store into unavailable, never an error page", async () => {
    const d = deps();
    d.store.historyPage = async () => { throw new Error("relation does not exist"); };
    expect((await handleChatRequest(get("/history"), actor, false, null, d)).status).toBe(503);
  });

  it("answerTurn answers for a shared-credit hire whose own allowance reads 0 remaining", async () => {
    const poolHire = { ...hire, hire: { ...hire.hire, budget: { remaining: 0, exhausted: false } } };
    const d = deps({ hire: async () => poolHire });
    const begun = await d.store.beginTurn({ tenantId: actor.workspaceId, subject: actor.subject }, { clientTurnId: "p", recipient: "sophia", text: "q" });
    await answerTurn(actor, (begun as any).turn, d);
    expect(d.forge!.complete).toHaveBeenCalled();
    expect(d.store.turns[0]).toMatchObject({ state: "answered" });
  });

  it("answerTurn refuses with no credits when Forge marks the hire exhausted", async () => {
    const spent = { ...hire, hire: { ...hire.hire, budget: { remaining: 0, exhausted: true } } };
    const d = deps({ hire: async () => spent });
    const begun = await d.store.beginTurn({ tenantId: actor.workspaceId, subject: actor.subject }, { clientTurnId: "e", recipient: "sophia", text: "q" });
    await answerTurn(actor, (begun as any).turn, d);
    expect(d.forge!.complete).not.toHaveBeenCalled();
    expect(d.store.turns[0]).toMatchObject({ state: "not_answered", reason: "could_not_answer" });
  });

  it("answerTurn writes could_not_answer when the model returns nothing", async () => {
    const d = deps({ forge: { complete: vi.fn(async () => null) } as any });
    const begun = await d.store.beginTurn({ tenantId: actor.workspaceId, subject: actor.subject }, { clientTurnId: "x", recipient: "sophia", text: "q" });
    await answerTurn(actor, (begun as any).turn, d);
    expect(d.store.turns[0]).toMatchObject({ state: "not_answered", reason: "could_not_answer" });
  });
});

describe("chat CSRF", () => {
  const secret = "s".repeat(40);
  const req = (headers: Record<string, string>) => new Request("https://acme.support.servicev8.com/agenticos-chat/v1/turns", {
    method: "POST", headers: { cookie: `${RUNTIME_SUPPORT_COOKIE}=session-value`, host: "acme.support.servicev8.com", ...headers },
  });
  it("accepts only this session's token from this host's own origin", () => {
    const token = chatCsrfToken(req({}), secret)!;
    expect(chatWriteAllowed(req({ "x-csrf-token": token, origin: "https://acme.support.servicev8.com" }), secret)).toBe(true);
    expect(chatWriteAllowed(req({ "x-csrf-token": token, origin: "https://evil.example" }), secret)).toBe(false);
    expect(chatWriteAllowed(req({ "x-csrf-token": "x".repeat(token.length), origin: "https://acme.support.servicev8.com" }), secret)).toBe(false);
    expect(chatWriteAllowed(req({ origin: "https://acme.support.servicev8.com" }), secret)).toBe(false);
  });
});

// CHAT-EMBED: the vendored package at a pinned version, served from Support's own origin. Copied from
// servicev8-tasks / collections test/agenticos-chat-vendor.test.ts.
describe("vendored @kamoze/servicev8-agenticos-chat", () => {
  const root = join(__dirname, "..");
  const vendor = join(root, "public", "vendor", "agenticos-chat");
  const read = (file: string) => readFileSync(file, "utf8");
  const version = read(join(vendor, "VERSION")).trim().split("\n");

  it("is pinned by version, Runtime commit and SHA-256 of each file", () => {
    expect(version[0]).toMatch(/^@kamoze\/servicev8-agenticos-chat \d+\.\d+\.\d+$/);
    expect(version[1]).toMatch(/^source kamoze\/servicev8-agentic-runtime@[0-9a-f]{40} packages\/agenticos-chat$/);
    const pins = Object.fromEntries(version.slice(2).map((line) => { const [, sha, file] = line.split(" "); return [file, sha]; }));
    expect(Object.keys(pins).sort()).toEqual(["agenticos-chat.css", "agenticos-chat.js"]);
    for (const [file, sha] of Object.entries(pins)) {
      expect(createHash("sha256").update(readFileSync(join(vendor, file))).digest("hex"), file).toBe(sha);
    }
  });

  it("carries the version banner and registers the one chat element", () => {
    const js = read(join(vendor, "agenticos-chat.js"));
    expect(js.split("\n", 1)[0]).toBe(`/* ${version[0]} */`);
    expect(js).toContain("sv8-agenticos-chat");
    expect(js).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|<iframe/);
  });

  it("mounts the shared element on Support's Chat page, with no chat code of Support's own", () => {
    const mount = read(join(root, "src", "components", "views", "AgenticosChatMount.tsx"));
    expect(mount).toContain('endpoint="/agenticos-chat/v1"');
    expect(mount).toContain('"/vendor/agenticos-chat/agenticos-chat.js"');
    expect(mount).not.toMatch(/iframe|<textarea|onKeyDown|innerHTML/);
    const page = read(join(root, "src", "app", "page.tsx"));
    expect(page).toContain('{activeTab === "ask" && <AgenticosChatMount />}');
    expect(page).not.toMatch(/AskWorkspaceView|CopilotConsoleModal|metaKey|ctrlKey|ForgeGwModal|handleDeductCredits/);
  });
});
