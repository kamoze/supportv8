import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { UserCredentialStore } from "@/lib/auth/credential-store";
import { INITIAL_SETTINGS, MarketplaceService } from "@/lib/services/marketplace-service";

const root = path.resolve(__dirname, "..");
const src = path.join(root, "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|js|jsx|mjs|json|css)$/.test(name) ? [full] : [];
  });
}

/** The shape of a value with every leaf replaced by its type, so two states can be compared without their slugs. */
function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shapeOf);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, inner]) => [key, shapeOf(inner)]));
  }
  return typeof value;
}

function marketplaceState(service: MarketplaceService, slug: string) {
  return {
    credits: service.getCredits(slug),
    connectors: service.getConnectors(slug),
    workforce: service.getWorkforceCatalog(slug),
    plans: service.getPlans(slug),
    members: service.getMembers(slug),
    settings: service.getSettings(slug),
    reports: service.getReports(slug),
    auditLogs: service.getAuditLogs(slug),
    connections: service.getConnectorConnections(slug),
    assignments: service.getConnectorAssignments(slug),
  };
}

describe("demo mode is gone", () => {
  it("has no demo module, routes or components", () => {
    for (const gone of [
      "src/lib/demo-mode.ts",
      "src/lib/auth/demo-rate-limit.ts",
      "src/app/api/auth/demo",
      "src/app/api/demo",
      "src/app/api/leads/demo-access",
      "src/components/demo",
      "src/components/DemoAccessModal.tsx",
    ]) {
      expect(existsSync(path.join(root, gone)), gone).toBe(false);
    }
  });

  it("leaves no demo flag, demo role, persona list or key-like sample anywhere under src", () => {
    const banned = ["SUPPORTV8_DEMO_MODE", "support_demo_operator", "DEMO_PERSONAS", "sv8_live_", "sk-ant-api03"];
    const hits: string[] = [];
    for (const file of sourceFiles(src)) {
      const text = readFileSync(file, "utf8");
      for (const word of banned) {
        if (text.includes(word)) hits.push(`${path.relative(root, file)}: ${word}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("starts the credential store with no users", () => {
    expect(new UserCredentialStore().listUsers()).toEqual([]);
  });
});

describe("every workspace starts from the same empty marketplace state", () => {
  const service = new MarketplaceService();
  const acme = marketplaceState(service, "acme");
  const fresh = marketplaceState(service, "some-new-workspace");

  it("gives a former demo slug the same shape as a new workspace", () => {
    expect(shapeOf(acme)).toEqual(shapeOf(fresh));
    expect({ ...acme, settings: null }).toEqual({ ...fresh, settings: null });
    expect(acme.settings).toEqual({ ...fresh.settings, tenantId: "tenant_acme", workspaceSlug: "acme", workspaceName: "acme" });
  });

  it.each([["acme", acme], ["some-new-workspace", fresh]] as const)("%s has no members, audit logs, reports or connections", (_slug, state) => {
    expect(state.members).toEqual([]);
    expect(state.auditLogs).toEqual([]);
    expect(state.reports).toEqual([]);
    expect(state.connections).toEqual([]);
    expect(state.connections.filter((connection) => connection.status === "active")).toEqual([]);
    expect(state.assignments).toEqual([]);
    expect(state.credits).toBe(0);
    expect(state.connectors.some((connector) => connector.isSubscribed || connector.status !== "available")).toBe(false);
    expect(state.connectors.every((connector) => connector.eventsPerDay === 0 && connector.endpointUrl === undefined)).toBe(true);
    expect(state.connectors.flatMap((connector) => connector.configFields).some((field) => "value" in field)).toBe(false);
    expect(state.workforce.some((employee) => employee.isHired)).toBe(false);
    expect(state.workforce.every((employee) => employee.rating === 0 && employee.hiredCount === 0)).toBe(true);
    expect(state.plans.some((plan) => plan.isCurrent)).toBe(false);
  });

  it("writes no invented hash on a new audit entry", () => {
    const entry = service.addAuditLog({
      actorName: "Test actor",
      actorRole: "tester",
      actorType: "human_admin",
      operation: "test.recorded",
      category: "marketplace",
      targetEntityId: "target_1",
      targetEntityType: "policy",
      riskLevel: "low",
      status: "executed",
      durationMs: 1,
      ipAddress: "",
      idempotencyKey: "idem_test",
      reasoning: "",
      metadata: {},
    }, "audit-shape-workspace");
    expect(entry.sha256Hash).toBeUndefined();
  });
});

describe("default settings carry no key-like values", () => {
  const secretFields = ["apiKey", "byomApiKey", "embeddingApiKey", "forgeGwApiKey"] as const;

  it("leaves every secret, identity and endpoint field empty", () => {
    for (const field of secretFields) expect(INITIAL_SETTINGS[field], field).toBe("");
    for (const field of ["tenantId", "workspaceName", "workspaceSlug", "keycloakRealm", "webhookUrl", "forgeGwEndpoint", "byomCustomEndpoint", "byomModel"] as const) {
      expect(INITIAL_SETTINGS[field], field).toBe("");
    }
  });

  it("contains nothing shaped like a credential or a sample tenant", () => {
    for (const settings of [INITIAL_SETTINGS, new MarketplaceService().getSettings("some-new-workspace")]) {
      for (const [field, value] of Object.entries(settings)) {
        if (typeof value !== "string") continue;
        expect(value, field).not.toMatch(/sv8_live|sk-|fgw_|whsec_|_live_|secret|acme|meridian/i);
        expect(value.length, field).toBeLessThan(40);
      }
      for (const field of secretFields) expect(settings[field], field).toBe("");
    }
  });
});
