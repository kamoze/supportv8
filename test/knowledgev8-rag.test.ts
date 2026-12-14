import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { chunkBody } from "@/lib/rag/chunker";
import { kv8RetrievalEngine, STATUS_WEIGHT } from "@/lib/rag/retrieval";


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

describe("KnowledgeV8-Aligned RAG Architecture", () => {
  beforeEach(stubKnowledgeV8);
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("extracts hierarchical section paths with heading-based chunker", () => {
    const markdownDoc = `
# Customer Authentication
Preamble text explaining authentication protocols.

## SAML 2.0 Identity Federation
Configure Okta and Azure AD enterprise identity providers.

### Entity ID Configuration
Entity ID must match the SP metadata URL.

## Multi-Factor Authentication
FIDO2 and WebAuthn hardware keys.
    `;

    const chunks = chunkBody(markdownDoc);
    expect(chunks.length).toBeGreaterThanOrEqual(3);

    const samlChunk = chunks.find((c) => c.section === "Customer Authentication > SAML 2.0 Identity Federation");
    expect(samlChunk).toBeDefined();
    expect(samlChunk?.content).toContain("Configure Okta and Azure AD");

    const entityChunk = chunks.find(
      (c) => c.section === "Customer Authentication > SAML 2.0 Identity Federation > Entity ID Configuration"
    );
    expect(entityChunk).toBeDefined();
    expect(entityChunk?.content).toContain("Entity ID must match");
  });

  it("applies status weighting favoring authoritative/reviewed sources over drafts", () => {
    expect(STATUS_WEIGHT.authoritative).toBe(1.15);
    expect(STATUS_WEIGHT.reviewed).toBe(1.0);
    expect(STATUS_WEIGHT.draft).toBe(0.8);
    expect(STATUS_WEIGHT.deprecated).toBe(0);
  });

  it("queries both curated concepts and raw documents in unified retrieval", async () => {
    const results = await kv8RetrievalEngine.query("database failover runbook", {
      tenantId: "tenant_acme",
      topK: 5,
      kind: "both",
    });

    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].title).toBeDefined();
    expect(results[0].status).toBeDefined();
    expect(results[0].score).toBeGreaterThan(0.6);
    expect(results[0].matchedSections.length).toBeGreaterThan(0);
  });

  it("performs long-context token-budgeted expansion", async () => {
    const results = await kv8RetrievalEngine.query("Checkout gateway timeout 504", {
      tenantId: "tenant_acme",
      topK: 3,
      budgetChars: 5000,
      includeBodies: true,
    });

    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].expandedBody).toBeDefined();
    expect(results[0].expandedBody!.length).toBeLessThanOrEqual(5000);
  });
});
