import type { Issue } from "@/lib/types";

/** A complete ticket for tests that create their own records. Override what the test cares about. */
export function makeIssue(overrides: Partial<Issue> & { id: string }): Issue {
  const now = new Date().toISOString();
  return {
    tenantId: "",
    source: "zendesk",
    externalId: `EXT-${overrides.id}`,
    sourceUrl: "",
    customerRef: `cust-${overrides.id}`,
    customerName: `Customer ${overrides.id}`,
    customerTier: "standard",
    summary: `Ticket ${overrides.id}`,
    category: "general",
    product: "",
    version: "",
    sentiment: "neutral",
    sentimentScore: 0,
    sentimentTrajectory: "stable",
    priority: "normal",
    confidence: 0.5,
    businessImpact: "low",
    sourceStatus: "open",
    resolutionRiskScore: 0.5,
    tags: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as Issue;
}
