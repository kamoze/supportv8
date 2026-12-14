import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { knowledgev8Connector } from "@/lib/connectors/knowledgev8-connector";
import { kv8RetrievalEngine } from "@/lib/rag/retrieval";


// KnowledgeV8 answers these reads; Support holds no seed concepts of its own.
const REMOTE_CONCEPTS = [
  {
    conceptId: "KV8-TEST-1",
    bundle: "engineering/infrastructure",
    type: "Playbook",
    title: "Database failover runbook",
    description: "Steps for circuit breaker database pool failover and 504 gateway timeout recovery.",
    body: "# Database failover\n\nDrain the pool, then fail over. Checkout gateway timeout 504 recovery steps.",
    status: "authoritative",
    trustTier: "human-reviewed",
    score: 0.9,
  },
  {
    conceptId: "KV8-TEST-2",
    bundle: "billing/finance",
    type: "Policy",
    title: "Refund authorization policy",
    description: "Refund authorization policy for this workspace.",
    body: "# Refund authorization policy",
    status: "reviewed",
    trustTier: "machine-confirmed",
    score: 0.8,
  },
];

function stubKnowledgeV8() {
  vi.stubEnv("KNOWLEDGEV8_API_KEY", "acme=kv8_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const path = new URL(String(input)).pathname;
    const body = path.endsWith("/v1/concepts") ? { concepts: REMOTE_CONCEPTS } : { results: REMOTE_CONCEPTS };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

describe("KnowledgeV8 as an Advanced RAG Source", () => {
  beforeEach(stubKnowledgeV8);
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("refuses a bare key with no workspace: one tenant's question never goes to another's workspace", async () => {
    vi.stubEnv("KNOWLEDGEV8_API_KEY", "kv8_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    vi.stubEnv("KNOWLEDGEV8_QUERY_API_KEY", "kv8_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    expect(knowledgev8Connector.getTenantApiKey("tenant-a")).toBeNull();
    vi.stubEnv("KNOWLEDGEV8_QUERY_API_KEY", "tenant-a=kv8_cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc");
    expect(knowledgev8Connector.getTenantApiKey("tenant-a")).toBe("kv8_cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc");
    expect(knowledgev8Connector.getTenantApiKey("tenant-b")).toBeNull();
  });

  it("fails closed with no configured key: no placeholder key, no request", async () => {
    vi.stubEnv("KNOWLEDGEV8_API_KEY", "");
    vi.stubEnv("KNOWLEDGEV8_QUERY_API_KEY", "");
    expect(knowledgev8Connector.getTenantApiKey("any-workspace")).toBeNull();
    expect(() => knowledgev8Connector.getTenantHeaders("any-workspace")).toThrow("knowledgev8_key_unconfigured");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await knowledgev8Connector.queryFederated("refund policy", { tenantSlug: "any-workspace" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("holds no seed concepts: with KnowledgeV8 unreachable, nothing is answered", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const results = await knowledgev8Connector.queryFederated("refund authorization policy", { tenantSlug: "acme" });
    expect(results).toEqual([]);
    expect(results.some((c) => /Sophia|Penelope|Refund Authorization Matrix/.test(`${c.title} ${c.body}`))).toBe(false);
  });

  it("queries remote KnowledgeV8 enterprise concepts with federated ranking", async () => {
    const results = await knowledgev8Connector.queryFederated("circuit breaker database pool failover", { tenantSlug: "acme" });

    expect(results.length).toBeGreaterThanOrEqual(1);
    const dbRunbook = results.find((c) => c.conceptId === "KV8-TEST-1");
    expect(dbRunbook).toBeDefined();
    expect(dbRunbook?.title).toContain("Database failover");
    expect(dbRunbook?.trustTier).toBe("human-reviewed");
  });

  it("filters remote concepts by trust-tier floor (human-reviewed vs machine-confirmed)", async () => {
    const humanOnly = await knowledgev8Connector.queryFederated("refund authorization policy", {
      tenantSlug: "acme",
      minTrust: "human-reviewed",
    });

    // KV8-TEST-2 is machine-confirmed, so it should not appear when minTrust is human-reviewed
    const machineOnlyDoc = humanOnly.find((c) => c.conceptId === "KV8-TEST-2");
    expect(machineOnlyDoc).toBeUndefined();

    const machineAllowed = await knowledgev8Connector.queryFederated("refund authorization policy", {
      tenantSlug: "acme",
      minTrust: "machine-confirmed",
    });
    const found = machineAllowed.find((c) => c.conceptId === "KV8-TEST-2");
    expect(found).toBeDefined();
  });

  it("synchronizes concepts from KnowledgeV8 workspace into local KB articles", async () => {
    const syncResult = await knowledgev8Connector.syncWorkspaceConcepts("acme");
    expect(syncResult.syncedCount).toBeGreaterThanOrEqual(1);
    expect(syncResult.timestamp).toBeDefined();
  });

  it("escalates support knowledge gaps back to KnowledgeV8 as proposals", async () => {
    const gap: import("@/lib/types").KnowledgeGap = {
      id: "GAP-201",
      topic: "Hardware Security Keys (FIDO2 / YubiKey)",
      recurringIssueCount: 86,
      confidence: 0.92,
      sampleQueries: ["How to bind YubiKey 5 Series?"],
      suggestedAction: "Author step-by-step setup guide for enterprise customers",
      status: "detected",
      firstDetected: new Date().toISOString(),
    };

    const escalation = await knowledgev8Connector.submitKnowledgeGapProposal(gap, "acme");
    expect(escalation.proposalId).toBeDefined();
    expect(escalation.status).toBe("submitted");
    expect(escalation.targetWorkspace).toBe("acme");
  });

  it("seamlessly blends local support articles and remote KnowledgeV8 concepts in unified retrieval", async () => {
    const unifiedResults = await kv8RetrievalEngine.query("circuit breaker failover 504", { topK: 5, tenantId: "tenant_acme" });
    expect(unifiedResults.length).toBeGreaterThanOrEqual(1);

    const kv8Match = unifiedResults.find((r) => r.title.includes("KnowledgeV8"));
    expect(kv8Match).toBeDefined();
    expect(kv8Match?.status).toBe("authoritative");
  });
});
