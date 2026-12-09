import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/chat/route";
import { marketplaceService } from "../src/lib/services/marketplace-service";

vi.mock("@/lib/workforce/hire-instances", () => ({
  hireInstanceIdFor: (slug: string) => ({ acme: "hi_test_workspace", meridian: "hi_test_workspace_2" } as Record<string, string>)[slug],
}));


describe("Ask managed LLM path", () => {
  beforeEach(() => {
    if (!marketplaceService.isAgentHired("emp_support_lead", "acme")) marketplaceService.hireWorkforceAgent("emp_support_lead", "acme");
    vi.stubEnv("FORGE_GATEWAY_URL", "http://forge.test");
    vi.stubEnv("FORGE_GATEWAY_MODEL_TOKEN", "model-token");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("starts every workspace with no hired employee, no current plan and no credits", () => {
    for (const tenant of ["fresh-one", "fresh-two"]) {
      expect(marketplaceService.getWorkforceCatalog(tenant).filter((employee) => employee.isHired)).toEqual([]);
      expect(marketplaceService.getPlans(tenant).some((plan) => plan.isCurrent)).toBe(false);
      expect(marketplaceService.getCredits(tenant)).toBe(0);
    }
  });

  it("calls the metered Forge completion with an Acme-only context", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        instanceId: "hi_test_workspace",
        tenantId: "tenant_acme",
        vertical: "supportv8",
        role: "support-intelligence-lead",
        displayName: "Sophia",
        name: "Sophia",
        status: "active",
        subscription: "demo",
        budget: {
          monthlyAllowance: 50_000,
          creditBalance: 0,
          usedThisPeriod: 0,
          remaining: 50_000,
          exhausted: false,
        },
        grants: [],
        outcomeKey: "answers_grounded",
        createdAt: new Date().toISOString(),
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        response: { content: "Acme has tenant-scoped active issues." },
        usage: { creditsUsed: 3 },
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(new NextRequest("http://localhost:3005/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "acme",
      },
      body: JSON.stringify({
        query: "Summarize the active issues",
        employeeId: "emp_support_lead",
      }),
    }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.data.runtime).toBe("forge_gateway");
    expect(payload.data.answer).toContain("Acme");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const completionUrl = fetchMock.mock.calls[1]?.[0] as URL;
    const completionInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const completionBody = JSON.parse(String(completionInit.body));
    expect(completionUrl.pathname).toBe("/v1/model/complete");
    expect(completionBody.tenantId).toBe("tenant_acme");
    expect(completionBody.instanceId).toBe("hi_test_workspace");
    expect(completionBody.request.messages[0].content).toContain("acme");
    expect(completionBody.request.messages[0].content).not.toContain("Acme Corp");
    expect(completionBody.request.messages[0].content).not.toContain("Meridian Logistics");
  });

  it("rejects any non-hired employee before a model call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await POST(new NextRequest("http://localhost:3005/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "meridian",
      },
      body: JSON.stringify({ query: "What is happening?", employeeId: "emp_incident_analyst" }),
    }));

    expect(response.status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
