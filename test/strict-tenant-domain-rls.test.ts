import { TEST_SEED_PASSWORD } from "./fixtures/seed-password";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { credentialStore, UserCredentialStore } from "@/lib/auth/credential-store";
import { issueService } from "@/lib/services/issue-service";
import { problemService } from "@/lib/services/problem-service";
import { insightsService } from "@/lib/services/insights-service";
import { db } from "@/lib/db/mock-data";
import { PostgresClient } from "@/lib/db/pg-client";
import { MockPostgresClient } from "./fixtures/mock-db-client";

describe("Strict Tenant Domain Isolation & Row-Level Security (RLS)", () => {
  let mockClient: MockPostgresClient;

  beforeEach(() => {
    mockClient = new MockPostgresClient();
    PostgresClient.setTestClient(mockClient);

    // Seed acme issues
    mockClient.issues.push(
      {
        id: "ISS-ACME-001",
        tenant_id: "tenant_acme",
        source: "zendesk",
        external_id: "ZD-1",
        category: "Billing",
        summary: "Billing issue",
        tags: ["billing"],
        created_at: new Date(),
      },
      {
        id: "ISS-ACME-002",
        tenant_id: "tenant_acme",
        source: "zendesk",
        external_id: "ZD-2",
        category: "Auth",
        summary: "Auth issue",
        tags: ["auth"],
        created_at: new Date(),
      }
    );

    // Seed meridian contractor issues
    mockClient.issues.push(
      {
        id: "ISS-MERIDIAN-001",
        tenant_id: "tenant_meridian",
        source: "zendesk",
        external_id: "ZD-M1",
        category: "contractor dispatch",
        summary: "Contractor lockbox issue",
        tags: ["contractor"],
        created_at: new Date(),
      }
    );

    // Seed acme problems
    mockClient.problems.push({
      id: "PRB-ACME-001",
      tenant_id: "tenant_acme",
      title: "SSO Outage",
      summary: "Auth failing",
      status: "active",
      confidence: 0.9,
      impact: "high",
      affected_customer_count: 5,
      affected_enterprise_count: 1,
      estimated_revenue_exposure: 15000,
      linked_issue_ids: ["ISS-ACME-002"],
      created_at: new Date(),
    });
  });

  afterEach(() => {
    PostgresClient.setTestClient(null);
  });
  describe("1. Strict Tenant Authentication & Cross-Domain Boundary Checks", () => {
    it("should REJECT cross-tenant login attempts (acme-movers account logging into acme domain)", async () => {
      // Register a customer tenant account
      credentialStore.registerUser({
        email: "admin@acme-movers.com",
        password: TEST_SEED_PASSWORD,
        tenantSlug: "acme-movers",
        role: "cx_lead",
      });

      const email = "admin@acme-movers.com";
      const pass = TEST_SEED_PASSWORD;
      const targetTenant = "acme"; // Attempting to login to acme workspace

      const result = await credentialStore.authenticate(email, pass, targetTenant);

      expect(result.success).toBe(false);
      expect(result.user).toBeUndefined();
      expect(result.error).toContain("Cross-tenant access denied");
      expect(result.error).toContain("acme-movers");
      expect(result.error).toContain("acme");
      expect(result.error).toContain("Row-Level Security");
    });

    it("should REJECT meridian contractor account logging into acme domain", async () => {
      credentialStore.registerUser({
        email: "dispatch@meridian.com",
        password: TEST_SEED_PASSWORD,
        tenantSlug: "meridian",
        role: "contractor_lead",
      });
      const email = "dispatch@meridian.com";
      const pass = TEST_SEED_PASSWORD;
      const targetTenant = "acme";

      const result = await credentialStore.authenticate(email, pass, targetTenant);

      expect(result.success).toBe(false);
      expect(result.user).toBeUndefined();
      expect(result.error).toContain("Cross-tenant access denied");
    });

    it("should ALLOW same-tenant login for acme-movers admin to acme-movers domain", async () => {
      const email = "admin@acme-movers.com";
      const pass = TEST_SEED_PASSWORD;
      const targetTenant = "acme-movers";

      const result = await credentialStore.authenticate(email, pass, targetTenant);

      expect(result.success).toBe(true);
      expect(result.user).toBeDefined();
      expect(result.user?.tenantSlug).toBe("acme-movers");
      expect(result.user?.email).toBe("admin@acme-movers.com");
    });

    it("should ALLOW same-tenant login for acme operator to acme domain", async () => {
      credentialStore.registerUser({
        email: "operator@acme.com",
        password: TEST_SEED_PASSWORD,
        tenantSlug: "acme",
        role: "operator",
      });
      const email = "operator@acme.com";
      const pass = TEST_SEED_PASSWORD;
      const targetTenant = "acme";

      const result = await credentialStore.authenticate(email, pass, targetTenant);

      expect(result.success).toBe(true);
      expect(result.user).toBeDefined();
      expect(result.user?.tenantSlug).toBe("acme");
    });
  });

  describe("2. Row-Level Security (RLS) on Tenant Data Services", () => {
    it("should isolate issues between tenants (acme vs acme-movers vs meridian)", async () => {
      const acmeIssues = await issueService.getAll({ tenant: "acme" });
      const meridianIssues = await issueService.getAll({ tenant: "meridian" });
      const acmeMoversIssues = await issueService.getAll({ tenant: "acme-movers" });

      // Acme issues should be present and contain non-contractor issues
      expect(acmeIssues.length).toBeGreaterThan(0);
      expect(acmeIssues.some((i) => !i.category?.includes("contractor") && !i.tags?.includes("contractor"))).toBe(true);

      // Meridian issues should only be contractor/logistics issues
      expect(meridianIssues.length).toBeGreaterThan(0);
      meridianIssues.forEach((i) => {
        const isContractor = i.category?.includes("contractor") || i.tags?.includes("contractor") || i.entityType === "contractor";
        expect(isContractor).toBe(true);
      });

      // Acme Movers dynamic tenant should start with isolated/empty dataset
      expect(acmeMoversIssues.length).toBe(0);
    });

    it("should isolate problems between tenants", async () => {
      const acmeProblems = await problemService.getAll("acme");
      const acmeMoversProblems = await problemService.getAll("acme-movers");

      expect(acmeProblems.length).toBeGreaterThan(0);
      expect(acmeMoversProblems.length).toBe(0);
    });

    it("should isolate actionable insights between tenants", async () => {
      const acmeInsights = await insightsService.getAll("acme");
      const acmeMoversInsights = await insightsService.getAll("acme-movers");

      expect(acmeInsights.length).toBeGreaterThan(0);
      expect(acmeMoversInsights.length).toBe(0);
    });

    it("should dynamically isolate newly added issues to their specific tenant", async () => {
      const newMoversIssue: any = {
        id: "ISS-MOVERS-001",
        tenant_id: "tenant_acme_movers",
        source: "zendesk",
        external_id: "MOV-9001",
        customer_ref: "CUST-9001",
        customer_name: "Moving Customer",
        customer_tier: "pro",
        summary: "Truck dispatch delayed by 2 hours",
        sentiment: "neutral",
        status: "open",
        priority: "medium",
        tags: ["moving", "dispatch"],
        created_at: new Date(),
      };

      mockClient.issues.push(newMoversIssue);
      db.addIssue(newMoversIssue, "acme-movers");

      const acmeMoversData = await issueService.getAll({ tenant: "acme-movers" });
      const acmeData = await issueService.getAll({ tenant: "acme" });

      expect(acmeMoversData.map((i) => i.id)).toContain("ISS-MOVERS-001");
      expect(acmeData.map((i) => i.id)).not.toContain("ISS-MOVERS-001");
    });

    it("should return a clean overview metrics slate for customer tenants without demo data leakage", () => {
      const moversMetrics = db.getOverviewMetrics("acme-movers");
      expect(moversMetrics.issueVolume).toBe(1); // from the newly added issue in previous test
      expect(moversMetrics.activeProblems).toBe(0);
      expect(moversMetrics.businessExposure).toBe(0);
      expect(moversMetrics.needsAttention.length).toBe(0);
      expect(moversMetrics.recentActivity.length).toBe(1); // contains activity for ISS-MOVERS-001
      expect(moversMetrics.aiWorkforce.length).toBe(0);

      const brandNewTenantMetrics = db.getOverviewMetrics("fresh-customer");
      expect(brandNewTenantMetrics.issueVolume).toBe(0);
      expect(brandNewTenantMetrics.activeProblems).toBe(0);
      expect(brandNewTenantMetrics.businessExposure).toBe(0);
      expect(brandNewTenantMetrics.needsAttention.length).toBe(0);
      expect(brandNewTenantMetrics.recentActivity.length).toBe(0);
      expect(brandNewTenantMetrics.aiDiscovered.length).toBe(0);
      expect(brandNewTenantMetrics.aiWorkforce.length).toBe(0);
    });

    it("should ensure no tenant has a pre-seeded account", () => {
      expect(new UserCredentialStore().listUsers()).toEqual([]);
    });

    it("should isolate insights and sources for meridian without leaking acme data", () => {
      const meridianData = db.getTenantData("meridian");
      expect(meridianData.insights.length).toBe(0);
      expect(meridianData.sources.length).toBe(0);
    });

    it("should enforce tenant scoping on issueService getById and updateIssue", async () => {
      const acmeIssues = await issueService.getAll({ tenant: "acme" });
      const targetAcmeIssue = acmeIssues[0];

      // Lookup within acme succeeds
      const foundInAcme = await issueService.getById(targetAcmeIssue.id, "acme");
      expect(foundInAcme).toBeDefined();
      expect(foundInAcme?.id).toBe(targetAcmeIssue.id);

      // Cross-tenant lookup for acme issue in acme-movers returns undefined/null
      const crossTenantLookup = await issueService.getById(targetAcmeIssue.id, "acme-movers");
      expect(crossTenantLookup).toBeFalsy();

      // Cross-tenant update for acme issue in acme-movers fails
      const crossTenantUpdate = await issueService.updateIssue(targetAcmeIssue.id, { status: "closed" }, "acme-movers");
      expect(crossTenantUpdate).toBeFalsy();
    });
  });
});
