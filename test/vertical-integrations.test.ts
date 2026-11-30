import { describe, it, expect } from "vitest";
import { verticalClients } from "@/lib/verticals/vertical-clients";

describe("supportV8 Vertical & Service Apps API Integration", () => {
  it("lists every vertical's operations and reports health as unknown, never as a made-up reading", async () => {
    const statuses = await verticalClients.getVerticalsStatus();
    expect(statuses.length).toBe(6);

    for (const status of statuses) {
      expect(status.status).toBe("unknown");
      expect(status.latencyMs).toBeNull();
      expect(status.lastPingAt).toBeNull();
    }

    const orderv8 = statuses.find((s) => s.vertical === "orderv8");
    expect(orderv8?.supportedOperations).toContain("order.lookup");
    expect(orderv8?.supportedOperations).toContain("order.refund");
    expect(statuses.find((s) => s.vertical === "dominion")?.supportedOperations).toContain("incident.lookup");
  });

  it.each([
    ["orderv8", "order.lookup"],
    ["orderv8", "order.refund"],
    ["propv8", "maintenance.create"],
    ["growthv8", "retention.campaign.trigger"],
    ["dominion", "incident.lookup"],
    ["workerv8", "dispatch.lookup"],
    ["carev8", "appointment.list"],
  ] as const)("reports %s %s as not connected and returns no data", async (vertical, operation) => {
    const result = await verticalClients.dispatch({ vertical, operation, payload: { orderId: "ORD-1", amount: 49 } });

    expect(result.success).toBe(false);
    expect(result.data).toBeNull();
    expect(result.latencyMs).toBeNull();
    expect(result.error).toMatch(/not connected/);
    expect(result.creditsRemaining).toBeUndefined();
  });
});
