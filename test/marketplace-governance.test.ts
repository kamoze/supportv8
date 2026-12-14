import { describe, it, expect } from "vitest";
import { marketplaceService } from "../src/lib/services/marketplace-service";

describe("Marketplace & Governance Suite", () => {
  it("keeps no local connector or employee catalog, and cannot move credits", () => {
    for (const removed of ["getConnectors", "getWorkforceCatalog", "hireWorkforceAgent", "isAgentHired", "toggleConnector", "deductCredits", "addCredits"]) {
      expect(removed in marketplaceService).toBe(false);
    }
  });

  it("starts a customer tenant with no plan, credits, subscriptions, hires, or members", () => {
    const tenant = `clean-market-${Date.now()}`;
    expect(marketplaceService.getCredits(tenant)).toBe(0);
    expect(marketplaceService.getPlans(tenant).some((plan) => plan.isCurrent)).toBe(false);
    expect(marketplaceService.getMembers(tenant)).toEqual([]);
  });

  it("starts the unresolved default tenant empty like any other workspace", () => {
    expect(marketplaceService.getCredits("default")).toBe(0);
    expect(marketplaceService.getPlans("default").some((plan) => plan.isCurrent)).toBe(false);
    expect(marketplaceService.getMembers("default")).toEqual([]);
  });

  it("keeps marketplace mutations isolated to one tenant", () => {
    const alpha = `market-alpha-${Date.now()}`;
    const beta = `market-beta-${Date.now()}`;
    marketplaceService.setCredits(500, alpha);

    expect(marketplaceService.getCredits(alpha)).toBe(500);
    expect(marketplaceService.getCredits(beta)).toBe(0);
    expect(marketplaceService.getPlans(beta).some((plan) => plan.isCurrent)).toBe(false);
  });



  it("holds no plan catalogue or price: plans are Forge Gateway's tiers for the account", async () => {
    expect("selectPlan" in marketplaceService).toBe(false);
    expect(marketplaceService.getPlans()).toEqual([]);
    expect(marketplaceService.getPlanCredits("plan_trial")).toBe(0);
    expect(marketplaceService.getPlanCredits("trial")).toBe(0);

    const accountId = `acct_tiers_${Date.now()}`;
    const env = { RUNTIME_FORGE_URL: process.env.RUNTIME_FORGE_URL, RUNTIME_FORGE_BILLING_TOKEN: process.env.RUNTIME_FORGE_BILLING_TOKEN };
    process.env.RUNTIME_FORGE_URL = "https://forge.test";
    process.env.RUNTIME_FORGE_BILLING_TOKEN = "billing-read-token";
    try {
      const fetchImpl = (async () => new Response(JSON.stringify({
        subscription: { status: "active", tier: "growth" },
        tiers: [
          { id: "starter", credits: 1000, priceUsd: 10, currency: "USD", billingInterval: "month" },
          { id: "growth", credits: 2000 },
        ],
        credits: { available: 1500, monthlyRemaining: 1500, topUpBalance: 0, serviceActive: true },
      }), { status: 200 })) as unknown as typeof fetch;
      await marketplaceService.syncForgeAccountPool(accountId, fetchImpl);
    } finally {
      process.env.RUNTIME_FORGE_URL = env.RUNTIME_FORGE_URL;
      process.env.RUNTIME_FORGE_BILLING_TOKEN = env.RUNTIME_FORGE_BILLING_TOKEN;
      if (env.RUNTIME_FORGE_URL === undefined) delete process.env.RUNTIME_FORGE_URL;
      if (env.RUNTIME_FORGE_BILLING_TOKEN === undefined) delete process.env.RUNTIME_FORGE_BILLING_TOKEN;
    }

    expect(marketplaceService.getPlans("any", { accountId })).toEqual([
      { id: "starter", name: "Starter", credits: 1000, priceMonthly: 10, currency: "USD", isCurrent: false },
      { id: "growth", name: "Growth", credits: 2000, isCurrent: true },
    ]);
  });

  it("should invite and register tenant team members with RBAC roles", () => {
    const newMember = marketplaceService.inviteMember(
      "Jordan Miller",
      "jordan.m@acme.com",
      "CX Operations Lead"
    );

    expect(newMember.id).toBeDefined();
    expect(newMember.email).toBe("jordan.m@acme.com");
    expect(newMember.status).toBe("invited");

    const members = marketplaceService.getMembers();
    expect(members.some((m) => m.email === "jordan.m@acme.com")).toBe(true);
  });

  it("should update tenant governance infrastructure settings", () => {
    const updated = marketplaceService.updateSettings({
      workspaceName: "Acme Global Scale",
      dataRetentionDays: 180,
    });

    expect(updated.workspaceName).toBe("Acme Global Scale");
    expect(updated.dataRetentionDays).toBe(180);
    expect(updated.postgresRlsEnabled).toBe(true);
  });
});
