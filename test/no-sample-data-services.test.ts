import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/keycloak", async (original) => ({
  ...(await original<typeof import("@/lib/auth/keycloak")>()),
  verifySupportAccessToken: vi.fn(),
}));

import { verifySupportAccessToken } from "@/lib/auth/keycloak";
import { db } from "@/lib/db/mock-data";
import { qaSynthesizer } from "@/lib/services/qa-scorecard-service";
import { vocDigest } from "@/lib/services/voc-digest-service";
import { customerHealth } from "@/lib/services/customer-health-service";
import { queueLoadBalancer } from "@/lib/services/queue-load-balancer-service";
import { staleWorkSweeper } from "@/lib/services/stale-work-sweeper";
import { slaEngine } from "@/lib/services/sla-engine-service";
import { voiceService } from "@/lib/voice/voice-service";
import { problemService } from "@/lib/services/problem-service";
import { ragIngestion } from "@/lib/services/rag-ingestion-service";
import { kv8RetrievalEngine } from "@/lib/rag/retrieval";
import { knowledgev8Connector } from "@/lib/connectors/knowledgev8-connector";
import { webCrawler } from "@/lib/services/web-crawler-service";
import { stripeConnector } from "@/lib/connectors/stripe-connector";
import { verticalClients } from "@/lib/verticals/vertical-clients";
import { knowledgeService } from "@/lib/services/knowledge-service";
import { clearRuntimeRecordsStateForTesting, handleRuntimeEmployeeRecordRead, signRuntimeEmployeeToken } from "@/lib/platform/runtime-records";
import * as cxSla from "@/app/api/cx/sla/route";
import * as cxHealth from "@/app/api/cx/customer-health/route";
import * as cxQa from "@/app/api/cx/qa-scorecards/route";
import * as cxQueue from "@/app/api/cx/queue/route";
import * as cxVoc from "@/app/api/cx/voc-digest/route";
import * as verticalsRoute from "@/app/api/verticals/route";
import * as voiceProvision from "@/app/api/voice/provision/route";
import * as voiceWebhook from "@/app/api/voice/webhook/route";
import * as stripeRoute from "@/app/api/connectors/stripe/route";
import * as crawlRoute from "@/app/api/knowledge/crawl/route";
import * as uploadRoute from "@/app/api/knowledge/upload/route";
import * as s3Route from "@/app/api/knowledge/s3-source/route";
import * as chunksRoute from "@/app/api/knowledge/chunks/route";
import * as curateRoute from "@/app/api/knowledge/curate/route";
import * as queryRoute from "@/app/api/knowledge/query/route";
import * as agentRoute from "@/app/api/agent/route";
import * as handoffRoute from "@/app/api/handoff/route";
import * as platformAgentsRoute from "@/app/api/platform/agents/route";
import * as interserviceRoute from "@/app/api/interservice/route";
import * as kv8SyncRoute from "@/app/api/knowledge/kv8-sync/route";
import * as problemsRoute from "@/app/api/problems/route";

const FRESH_WORKSPACES = ["acme", "some-new-workspace"] as const;
const tenantIdOf = (slug: string) => `tenant_${slug.replace(/-/g, "_")}`;

const HOST = "owned.support.servicev8.com";
const request = (pathname: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
  new NextRequest(`https://${HOST}${pathname}`, {
    method: init.method || "GET",
    headers: {
      host: HOST,
      "content-type": "application/json",
      // A caller-chosen workspace header must never be honoured.
      "x-tenant-slug": "acme",
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

const signIn = () =>
  vi.mocked(verifySupportAccessToken).mockResolvedValue({
    sub: "actor",
    tenant_id: "tenant_owned",
    realm_access: { roles: ["support_operator"] },
  } as never);

beforeEach(() => {
  vi.mocked(verifySupportAccessToken).mockReset();
  delete process.env.DATABASE_URL;
});

describe("services hold no sample data", () => {
  it.each(FRESH_WORKSPACES)("in-memory store is empty for '%s'", (slug) => {
    const data = db.getTenantData(slug);
    expect(data.issues).toEqual([]);
    expect(data.problems).toEqual([]);
    expect(data.insights).toEqual([]);
    expect(data.sources).toEqual([]);
    expect(data.documents).toEqual([]);
    expect(data.documentChunks).toEqual([]);
    expect(data.webSources).toEqual([]);
    expect(data.isClean).toBe(true);
    expect(data.adminName).toBeUndefined();
    expect(db.getTenantAdminName(slug)).toBe("");

    expect(db.getOverviewMetrics(slug)).toEqual({
      csat: 0,
      csatChange: 0,
      issueVolume: 0,
      issueVolumeChange: 0,
      activeProblems: 0,
      varrRate: 0,
      businessExposure: 0,
      needsAttention: [],
      aiDiscovered: [],
      recentActivity: [],
      aiWorkforce: [],
    });
  });

  it("starts with no unscoped records and no pre-registered workspaces", () => {
    for (const key of ["issues", "problems", "insights", "sources", "articles", "gaps", "proposals", "documents", "webSources"] as const) {
      // Other suites may add their own records; none may carry a seeded identity.
      expect(JSON.stringify(db[key])).not.toMatch(/tenant_default|tenant_acme|tenant_meridian|Acme/);
    }
    for (const slug of ["lexi-s-planthouse", "winnie-shoes-demo", "windowsdemo"]) {
      expect(db.getTenantData(slug).adminName).toBeUndefined();
      expect(db.getTenantAdminName(slug)).toBe("");
    }
    expect(db).not.toHaveProperty("tenant");
    expect(db).not.toHaveProperty("policy");
    expect(db).not.toHaveProperty("staleWork");
  });

  it.each(FRESH_WORKSPACES)("CX services return empty results for '%s'", (slug) => {
    expect(qaSynthesizer.getQaMetrics(slug)).toEqual({
      overallQaAverage: 0,
      aiEmployeeAverage: 0,
      humanAgentAverage: 0,
      hallucinationRate: 0,
      fcrAverage: 0,
      scorecards: [],
    });

    expect(customerHealth.getHealthRadar(slug)).toEqual({
      avgHealthScore: 0,
      totalArrAtRisk: 0,
      criticalCount: 0,
      concerningCount: 0,
      healthyCount: 0,
      activeVipChurnAlerts: [],
      accounts: [],
    });

    expect(queueLoadBalancer.getQueueMetrics(slug)).toEqual({
      overallCapacityPercentage: 0,
      totalActiveConversations: 0,
      channels: [],
      rules: [],
    });
    expect(queueLoadBalancer.rebalanceQueues(slug).success).toBe(false);

    expect(slaEngine.getSlaOverview(slug)).toEqual({
      attainmentRate: 0,
      totalTracked: 0,
      healthyCount: 0,
      atRiskCount: 0,
      breachedCount: 0,
      tickets: [],
    });

    expect(vocDigest.getVocOverview(slug)).toEqual({
      overallCsat: 0,
      customerEffortScore: 0,
      netPromoterScore: 0,
      topDiscontentDriver: "",
      topDelightDriver: "",
      csatDistribution: [],
      topDelightArticles: [],
      clusters: [],
    });

    const digest = vocDigest.generateShiftDigest(slug);
    expect(digest.ongoingProblems).toEqual([]);
    expect(digest.vipAtRiskAccounts).toEqual([]);
    expect(digest.topOvernightPainPoints).toEqual([]);
    expect(digest.recommendedFocusAreas).toEqual([]);
    expect(digest.staleTicketsSwept).toBe(0);
    expect(Object.values(digest.keyMetrics).every((v) => v === 0)).toBe(true);

    expect(staleWorkSweeper.getCandidates(slug)).toEqual([]);
    expect(staleWorkSweeper.runDryRun(slug)).toEqual({
      totalScanned: 0,
      candidatesFound: 0,
      safeToCloseCount: 0,
      remindCustomerCount: 0,
      linkToProblemCount: 0,
      candidates: [],
    });
  });

  it.each(FRESH_WORKSPACES)("voice and knowledge services return empty results for '%s'", async (slug) => {
    const tenantId = tenantIdOf(slug);
    expect(voiceService.getPhoneConfigs(tenantId)).toEqual([]);
    expect(voiceService.getSessions(tenantId)).toEqual([]);

    expect(ragIngestion.getDocuments(tenantId)).toEqual([]);
    expect(await ragIngestion.getDurableDocuments(tenantId)).toEqual([]);
    expect(ragIngestion.getS3Sources(tenantId)).toEqual([]);
    expect(webCrawler.getWebSources(tenantId)).toEqual([]);
  });

  it("voice holds no sample session and no tool answers for an unknown session", async () => {
    expect(voiceService.getSessions("tenant_acme").find((s) => s.id === "vcall_101")).toBeUndefined();
    await expect(
      voiceService.executeVoiceTool({ sessionId: "vcall_101", toolName: "knowledge.rag.search", input: { query: "okta" } })
    ).rejects.toThrow(/not found/);
  });

  it("retrieval finds nothing in the local store for a workspace with no knowledge", async () => {
    vi.spyOn(knowledgev8Connector, "queryFederated").mockResolvedValue([]);
    for (const slug of FRESH_WORKSPACES) {
      expect(await kv8RetrievalEngine.query("okta saml sso checkout gateway", { tenantId: tenantIdOf(slug), kind: "document" })).toEqual(
        []
      );
    }
  });

  it("knowledge lists do not fall back to memory when the database answers with no rows", async () => {
    process.env.DATABASE_URL = "postgres://unused";
    const emptyDb = { withTenantSession: async (_t: string, fn: (s: { query: () => Promise<never[]> }) => unknown) => fn({ query: async () => [] }) };
    const service = new (ragIngestion.constructor as new (client: unknown) => typeof ragIngestion)(emptyDb);
    db.articles.push({ id: "KB-MEM", title: "In memory only", summary: "", category: "general" } as (typeof db.articles)[number]);
    try {
      expect(await service.getDurableArticles("tenant_some_new_workspace")).toEqual([]);
      expect(await service.getDurableDocuments("tenant_some_new_workspace")).toEqual([]);
    } finally {
      db.articles.splice(db.articles.findIndex((a) => a.id === "KB-MEM"), 1);
    }
  });

  it("the crawler reports an unreachable page and stores nothing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("getaddrinfo ENOTFOUND"));
    try {
      await expect(
        webCrawler.crawlAndIngest({ tenantId: "tenant_some_new_workspace", url: "https://docs.example.invalid/guide" })
      ).rejects.toThrow(/Could not fetch/);
      expect(webCrawler.getWebSources("tenant_some_new_workspace")).toEqual([]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("Stripe reports not connected and makes up no customer, refund or account", async () => {
    // The connector reads its key at import; this suite runs without one.
    expect(stripeConnector.getStatus()).toMatchObject({ connected: false, configured: false, secretKeyMasked: "", publishableKeyMasked: "" });

    for (const term of ["billing@acme.example", "cus_123"]) {
      expect(await stripeConnector.lookupCustomer(term)).toMatchObject({ found: false, reason: "not_connected" });
    }

    const refund = await stripeConnector.processRefund({ chargeId: "ch_test", amount: 49 });
    expect(refund).toMatchObject({ success: false, refundId: "", status: "failed", gatewayReference: "" });

    const connection = await stripeConnector.testConnection();
    expect(connection.success).toBe(false);
    expect(connection.accountId).toBeUndefined();
  });

  it("a Stripe event with no mapped workspace creates no ticket anywhere", async () => {
    const result = await stripeConnector.processWebhookEvent({
      id: "evt_1",
      type: "charge.failed",
      data: { object: { id: "ch_1", amount: 7900, currency: "usd" } },
    });
    expect(result.issueId).toBeUndefined();
    for (const slug of FRESH_WORKSPACES) expect(db.getTenantData(slug).issues).toEqual([]);
  });

  it("a Stripe event for a named workspace carries only the event's own values", async () => {
    const slug = "stripe-event-workspace";
    const result = await stripeConnector.processWebhookEvent(
      { id: "evt_2", type: "charge.failed", data: { object: { id: "ch_2", amount: 7900, currency: "usd" } } },
      slug
    );
    const issue = db.getTenantData(slug).issues.find((i) => i.id === result.issueId)!;
    expect(issue.externalId).toBe("ch_2");
    expect(issue.summary).toContain("79.00 USD");
    expect(issue.customerName).toBe("");
    expect(issue.assignedTo).toBeUndefined();
    expect(issue.problemId).toBeUndefined();
    expect(issue.recommendedAction).toBeUndefined();
    expect(db.getTenantData("acme").issues).toEqual([]);
  });

  it("verticals report unknown health and dispatch nothing", async () => {
    for (const status of await verticalClients.getVerticalsStatus()) {
      expect(status).toMatchObject({ status: "unknown", latencyMs: null, lastPingAt: null });
    }
    const result = await verticalClients.dispatch({ vertical: "orderv8", operation: "order.refund", payload: { amount: 49 } });
    expect(result).toMatchObject({ success: false, data: null, latencyMs: null });
  });

  it("runtime records hold no tickets after a reset", async () => {
    process.env.SUPPORTV8_RUNTIME_SESSION_SECRET = "test-session-secret-that-is-at-least-thirty-two-bytes-long";
    clearRuntimeRecordsStateForTesting();
    for (const slug of ["tenant-a", "some-new-workspace"]) {
      const token = signRuntimeEmployeeToken({ actorId: "runtime-arthur", employeeName: "Arthur", tenantDomain: slug });
      const res = await handleRuntimeEmployeeRecordRead(
        new Request(`https://${slug}.support.servicev8.com/api/runtime/tickets`, {
          headers: { host: `${slug}.support.servicev8.com`, authorization: `Bearer ${token}` },
        })
      );
      const body = await res.json();
      // Either an empty list or a refusal; never seeded tickets.
      expect(body.tickets ?? []).toEqual([]);
    }
  });

  it("knowledge and problem services expose no seeding", () => {
    expect(knowledgeService.getGaps()).toEqual([]);
    expect(problemService).not.toHaveProperty("seedDemoProblems");
  });
});

describe("routes take the workspace from the session only", () => {
  // The resolver has a header-based path for local development; production has none.
  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));
  afterEach(() => vi.unstubAllEnvs());

  const guarded: Array<[string, (req: NextRequest) => Promise<Response>, string, string, unknown?]> = [
    ["GET /api/cx/sla", cxSla.GET, "/api/cx/sla?tenant=acme", "GET"],
    ["POST /api/cx/sla", cxSla.POST, "/api/cx/sla?tenant=acme", "POST", { ticketId: "t_sla_001", assignee: "x" }],
    ["GET /api/cx/customer-health", cxHealth.GET, "/api/cx/customer-health?tenant=acme", "GET"],
    ["POST /api/cx/customer-health", cxHealth.POST, "/api/cx/customer-health", "POST", { accountId: "acc_acme_01" }],
    ["GET /api/cx/qa-scorecards", cxQa.GET, "/api/cx/qa-scorecards?tenant=acme", "GET"],
    ["POST /api/cx/qa-scorecards", cxQa.POST, "/api/cx/qa-scorecards", "POST", { conversationId: "c1" }],
    ["GET /api/cx/queue", cxQueue.GET, "/api/cx/queue?tenant=acme", "GET"],
    ["POST /api/cx/queue", cxQueue.POST, "/api/cx/queue", "POST", {}],
    ["GET /api/cx/voc-digest", cxVoc.GET, "/api/cx/voc-digest?tenant=acme", "GET"],
    ["POST /api/cx/voc-digest", cxVoc.POST, "/api/cx/voc-digest?tenant=acme", "POST", {}],
    ["GET /api/verticals", verticalsRoute.GET, "/api/verticals?tenant=acme", "GET"],
    ["POST /api/verticals", verticalsRoute.POST, "/api/verticals", "POST", { vertical: "orderv8", operation: "order.refund" }],
    ["GET /api/voice/provision", voiceProvision.GET, "/api/voice/provision?tenantId=tenant_acme", "GET"],
    ["POST /api/voice/provision", voiceProvision.POST, "/api/voice/provision", "POST", { action: "provision", tenantId: "tenant_acme", employeeId: "e", phoneNumber: "+1" }],
    ["PUT /api/voice/provision", voiceProvision.PUT, "/api/voice/provision", "PUT", { configId: "phone_01" }],
    ["DELETE /api/voice/provision", voiceProvision.DELETE, "/api/voice/provision?configId=phone_01", "DELETE"],
    ["GET /api/connectors/stripe", stripeRoute.GET, "/api/connectors/stripe?email=a@b.c", "GET"],
    ["POST /api/connectors/stripe", stripeRoute.POST, "/api/connectors/stripe", "POST", { action: "process_refund", payload: { amount: 49 } }],
    ["GET /api/knowledge/crawl", crawlRoute.GET, "/api/knowledge/crawl?tenant=acme", "GET"],
    ["POST /api/knowledge/crawl", crawlRoute.POST, "/api/knowledge/crawl?tenant=acme", "POST", { url: "https://example.invalid" }],
    ["GET /api/knowledge/upload", uploadRoute.GET, "/api/knowledge/upload?tenant=acme", "GET"],
    ["POST /api/knowledge/upload", uploadRoute.POST, "/api/knowledge/upload?tenant=acme", "POST", { filename: "a.md", content: "x" }],
    ["GET /api/knowledge/s3-source", s3Route.GET, "/api/knowledge/s3-source?tenant=acme", "GET"],
    ["POST /api/knowledge/s3-source", s3Route.POST, "/api/knowledge/s3-source?tenant=acme", "POST", { bucketName: "b" }],
    ["GET /api/knowledge/chunks", chunksRoute.GET, "/api/knowledge/chunks?tenant=acme&documentId=doc_s3_001", "GET"],
    ["POST /api/knowledge/chunks", chunksRoute.POST, "/api/knowledge/chunks?tenant=acme", "POST", { action: "delete_chunk", chunkId: "c" }],
    ["POST /api/knowledge/curate", curateRoute.POST, "/api/knowledge/curate?tenant=acme", "POST", { documentId: "d", title: "t" }],
    ["POST /api/knowledge/query", queryRoute.POST, "/api/knowledge/query?tenant=acme", "POST", { query: "okta" }],
    ["POST /api/agent", agentRoute.POST, "/api/agent", "POST", {}],
  ];

  it.each(guarded)("%s refuses a request with no session", async (_name, handler, pathname, method, body) => {
    const res = await handler(request(pathname, { method, body }));
    expect(res.status).toBe(401);
    expect(verifySupportAccessToken).not.toHaveBeenCalled();
  });

  it("serves the signed-in workspace its own empty CX data and ignores ?tenant=", async () => {
    signIn();
    const get = async (handler: (req: NextRequest) => Promise<Response>, pathname: string) => {
      const res = await handler(request(pathname, { token: "valid" }));
      expect(res.status).toBe(200);
      return (await res.json()).data;
    };

    expect((await get(cxSla.GET, "/api/cx/sla?tenant=acme")).tickets).toEqual([]);
    expect((await get(cxHealth.GET, "/api/cx/customer-health?tenant=acme")).accounts).toEqual([]);
    expect((await get(cxQa.GET, "/api/cx/qa-scorecards?tenant=acme")).scorecards).toEqual([]);
    expect(await get(cxQueue.GET, "/api/cx/queue?tenant=acme")).toMatchObject({ channels: [], rules: [] });
    expect((await get(cxVoc.GET, "/api/cx/voc-digest?tenant=acme")).voc.clusters).toEqual([]);
    expect(await get(voiceProvision.GET, "/api/voice/provision?tenantId=tenant_acme")).toEqual([]);
    expect(await get(s3Route.GET, "/api/knowledge/s3-source?tenant=acme")).toEqual([]);
    expect(await get(crawlRoute.GET, "/api/knowledge/crawl?tenant=acme")).toEqual([]);
    expect(await get(uploadRoute.GET, "/api/knowledge/upload?tenant=acme")).toEqual([]);
  });

  it("signed-in actions that have nothing real behind them say so", async () => {
    signIn();
    const call = async (handler: (req: NextRequest) => Promise<Response>, pathname: string, method: string, body?: unknown) => {
      const res = await handler(request(pathname, { method, body, token: "valid" }));
      return { status: res.status, json: await res.json() };
    };

    expect((await call(cxQa.POST, "/api/cx/qa-scorecards", "POST", { conversationId: "c1" })).status).toBe(501);
    expect((await call(cxVoc.POST, "/api/cx/voc-digest", "POST", { action: "broadcast" })).status).toBe(501);
    expect((await call(cxQueue.POST, "/api/cx/queue", "POST", {})).json.success).toBe(false);
    expect((await call(cxSla.POST, "/api/cx/sla", "POST", { ticketId: "t_sla_001", assignee: "Someone" })).status).toBe(404);
    expect((await call(cxHealth.POST, "/api/cx/customer-health", "POST", { accountId: "acc_acme_01" })).status).toBe(404);

    const stripeLookup = await call(stripeRoute.GET, "/api/connectors/stripe?email=billing@acme.example", "GET");
    expect(stripeLookup.status).toBe(503);
    expect(stripeLookup.json).toMatchObject({ success: false, customer: null, reason: "not_connected" });
    expect((await call(stripeRoute.POST, "/api/connectors/stripe", "POST", { action: "simulate_event" })).status).toBe(400);
    const refund = await call(stripeRoute.POST, "/api/connectors/stripe", "POST", {
      action: "process_refund",
      payload: { chargeId: "ch_1", amount: "49" },
    });
    expect(refund.json.success).toBe(false);

    const dispatch = await call(verticalsRoute.POST, "/api/verticals", "POST", { vertical: "orderv8", operation: "order.refund" });
    expect(dispatch.status).toBe(503);
    expect(dispatch.json.data.data).toBeNull();

    // The agent run has no default customer, message or ticket.
    expect((await call(agentRoute.POST, "/api/agent", "POST", {})).status).toBe(400);
    expect((await call(problemsRoute.POST, "/api/problems", "POST", { action: "seed" })).json.success).toBe(false);
  });

  it("a signed-in workspace cannot touch another workspace's voice config", async () => {
    const other = await voiceService.provisionVoiceAgent({
      tenantId: "tenant_someone_else",
      employeeId: "emp_x",
      provider: "vapi",
      phoneNumber: "+1 555 0100",
    });
    signIn();
    const res = await voiceProvision.DELETE(
      request(`/api/voice/provision?configId=${other.config!.id}`, { method: "DELETE", token: "valid" })
    );
    expect(res.status).toBe(404);
    expect(voiceService.getPhoneConfigs("tenant_someone_else")).toHaveLength(1);
  });

  it("the public voice webhook serves no data without a real session", async () => {
    const res = await voiceWebhook.POST(
      request("/api/voice/webhook", { method: "POST", body: { event: "tool_call", sessionId: "vcall_101", toolName: "support.ticket.lookup" } })
    );
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.data).toBeUndefined();
  });

  it("handoff and kv8-sync make up no workspace or knowledge gap", async () => {
    signIn();
    const handoff = await handoffRoute.POST(request("/api/handoff", { method: "POST", token: "valid", body: { targetVertical: "orderv8", tenantId: "tenant_victim" } }));
    expect(handoff.status).toBe(200);
    // The body's tenant is ignored: the hand-off is the session's own workspace.
    expect((await handoff.json()).payload.tenantId).toBe("owned");

    const gap = await kv8SyncRoute.POST(request("/api/knowledge/kv8-sync", { method: "POST", token: "valid", body: { action: "submit_gap", gapId: "GAP-CUSTOM" } }));
    expect(gap.status).toBe(404);
  });

  it("platform agents, interservice, handoff and kv8-sync refuse a caller with no session, whatever tenant it names", async () => {
    const calls: Array<[string, () => Promise<Response>]> = [
      ["agents GET", () => platformAgentsRoute.GET(request("/api/platform/agents"))],
      ["agents intern", () => platformAgentsRoute.POST(request("/api/platform/agents", { method: "POST", body: { role: "ai_intern", tenantId: "tenant_victim", ticketId: "T", ticketTitle: "t", ticketBody: "b" } }))],
      ["agents background", () => platformAgentsRoute.POST(request("/api/platform/agents", { method: "POST", body: { role: "background_agent", tenantId: "tenant_victim" } }))],
      ["agents chatbot", () => platformAgentsRoute.POST(request("/api/platform/agents", { method: "POST", body: { agentClass: "interactive", tenantId: "tenant_victim", content: "hi" } }))],
      ["interservice GET", () => interserviceRoute.GET(request("/api/interservice"))],
      ["interservice POST", () => interserviceRoute.POST(request("/api/interservice", { method: "POST", body: { targetService: "dominion", tenantId: "tenant_victim" } }))],
      ["handoff accept", () => handoffRoute.POST(request("/api/handoff", { method: "POST", body: { action: "accept", payload: { tenantId: "victim", accountId: "acct_attacker", credits: 999999 } } }))],
      ["handoff GET", () => handoffRoute.GET(request("/api/handoff?accountId=acct_victim"))],
      ["kv8-sync GET", () => kv8SyncRoute.GET(request("/api/knowledge/kv8-sync"))],
      ["kv8-sync POST", () => kv8SyncRoute.POST(request("/api/knowledge/kv8-sync", { method: "POST", body: { action: "sync", workspaceId: "victim" } }))],
    ];
    for (const [name, call] of calls) {
      const res = await call();
      expect(res.status, name).toBe(401);
      expect(JSON.stringify(await res.json()), name).not.toMatch(/victim|acct_attacker/);
    }
  });

  it("with a session, the platform and interservice routes act for the session's tenant only", async () => {
    signIn();
    const intern = await platformAgentsRoute.POST(request("/api/platform/agents", { method: "POST", token: "valid", body: { role: "ai_intern", tenantId: "tenant_victim", ticketId: "T-1", ticketTitle: "Login", ticketBody: "SSO error" } }));
    expect(intern.status).toBe(200);
    expect(JSON.stringify(await intern.json())).not.toContain("tenant_victim");

    const refund = await interserviceRoute.POST(request("/api/interservice", { method: "POST", token: "valid", body: { targetService: "forge_symphony", operation: "orderv8.refund" } }));
    expect(refund.status).toBe(403);

    signIn();
    const unsignedAccept = await handoffRoute.POST(request("/api/handoff", { method: "POST", token: "valid", body: { action: "accept", payload: { tenantId: "owned", accountId: "acct_attacker", credits: 999999 } } }));
    expect(unsignedAccept.status).toBe(403);
  });
});

describe("removed sample data is gone from the source", () => {
  const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

  const removed: Record<string, string[]> = {
    "src/lib/db/mock-data.ts": [
      "DEFAULT_TENANT",
      "INITIAL_SOURCES",
      "INITIAL_PROBLEMS",
      "INITIAL_ISSUES",
      "INITIAL_INSIGHTS",
      "INITIAL_KNOWLEDGE_ARTICLES",
      "INITIAL_KNOWLEDGE_GAPS",
      "INITIAL_KNOWLEDGE_PROPOSALS",
      "INITIAL_STALE_WORK",
      "INITIAL_OVERVIEW_METRICS",
      "INITIAL_POLICY",
      "tenant_default",
      "lexi-s-planthouse",
      "winnie-shoes-demo",
      "windowsdemo",
      "Sarah Chen",
      "demo-mode",
    ],
    "src/lib/services/qa-scorecard-service.ts": ["INITIAL_QA_SCORECARDS", "qa_eval_101"],
    "src/lib/services/voc-digest-service.ts": ["INITIAL_VOC_CLUSTERS", "INITIAL_CSAT_DISTRIBUTION", "TOP_DELIGHT_ARTICLES", "Payment Gateway 504"],
    "src/lib/services/customer-health-service.ts": ["INITIAL_ACCOUNT_HEALTH_PROFILES", "acc_acme_01"],
    "src/lib/services/queue-load-balancer-service.ts": ["INITIAL_CHANNEL_LOADS", "INITIAL_SKILL_ROUTING_RULES"],
    "src/lib/services/stale-work-sweeper.ts": ["1420", "db.staleWork"],
    "src/lib/services/sla-engine-service.ts": ["t_sla_00", "ISS-1001", "baseElapsed"],
    "src/lib/voice/voice-service.ts": ["INITIAL_PHONE_CONFIGS", "INITIAL_VOICE_SESSIONS", "vcall_101", "Marcus Vance"],
    "src/lib/services/problem-service.ts": ["seedDemoProblems"],
    "src/app/api/problems/route.ts": ["seedDemoProblems", "simulate"],
    "src/lib/services/rag-ingestion-service.ts": ["initialS3Sources", "simulatedFiles", "tenant_default", "acme-engineering-vault"],
    "src/lib/services/web-crawler-service.ts": ["Fallback for simulated", "mockHtmlContent"],
    "src/lib/connectors/stripe-connector.ts": ["Acme Cloud Infrastructure", "billing@acmecloud.com", "mockRefundId", "acct_supportv8_enterprise_sandbox", "tenant_default", "PRB-218"],
    "src/app/api/connectors/stripe/route.ts": ["simulate_event", "Elena Rostova"],
    "src/lib/verticals/vertical-clients.ts": ["Math.random", "\"healthy\",", "TRK-FEDEX", "Carlos Ramirez"],
    "src/lib/platform/runtime-records.ts": ["INITIAL_ISSUES", "getTenantMockTickets", "mock-data"],
    "src/app/api/portal/tickets/route.ts": ["mockPool", "db.issues"],
    "src/app/api/agent/route.ts": ["Sarah Jenkins", "ZD-884233", "mock-data", "PRB-218", "acme.servicev8.internal"],
    "src/app/api/handoff/route.ts": ["mock-data", "db.tenant", "C-1920"],
    "src/app/api/knowledge/kv8-sync/route.ts": ["GAP-CUSTOM", "Hardware Security Keys"],
  };

  it.each(Object.entries(removed))("%s", (file, names) => {
    const source = read(file);
    for (const name of names) expect(source, `${file} still contains ${name}`).not.toContain(name);
  });

  const noSlugChecks = [
    ...Object.keys(removed),
    "src/lib/rag/retrieval.ts",
    "src/lib/api/session-tenant.ts",
    "src/app/api/cx/sla/route.ts",
    "src/app/api/cx/customer-health/route.ts",
    "src/app/api/cx/qa-scorecards/route.ts",
    "src/app/api/cx/queue/route.ts",
    "src/app/api/cx/voc-digest/route.ts",
    "src/app/api/verticals/route.ts",
    "src/app/api/voice/provision/route.ts",
    "src/app/api/voice/webhook/route.ts",
    "src/app/api/knowledge/crawl/route.ts",
    "src/app/api/knowledge/upload/route.ts",
    "src/app/api/knowledge/s3-source/route.ts",
    "src/app/api/knowledge/chunks/route.ts",
    "src/app/api/knowledge/curate/route.ts",
    "src/app/api/knowledge/query/route.ts",
    "src/app/api/stale-work/route.ts",
  ];

  it.each(noSlugChecks)("%s names no demo workspace and reads no workspace from the query", (file) => {
    const source = read(file);
    expect(source).not.toMatch(/["'`]acme["'`]/);
    expect(source).not.toMatch(/meridian/i);
    expect(source).not.toMatch(/Acme/);
    expect(source).not.toMatch(/searchParams\.get\(["']tenant(Id)?["']\)/);
    expect(source).not.toMatch(/x-tenant-slug/);
  });
});
