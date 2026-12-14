import { readFileSync } from "node:fs";
import { afterEach, describe, it, expect } from "vitest";
import { WorkforceGovernance } from "../src/lib/workforce-spine/governance";
import { WorkforceSpine } from "../src/lib/workforce-spine/orchestrator";
import { WarmVoiceTransferEngine } from "../src/lib/workforce-spine/voice-transfer";
import {
  activeSupportWorkforceForTesting,
  setSupportWorkforceForTesting,
} from "../src/lib/workforce/registry-workforce";

const SCOPE = { accountId: "acct_spine", tenantId: "tenant_rt_spine" };

describe("ServiceV8 Workforce Spine: employees come from Registry only", () => {
  afterEach(() => setSupportWorkforceForTesting(null));

  it("keeps no roster, personal contact details, quotas or voice profiles in source", () => {
    const source = ["governance.ts", "types.ts", "voice-transfer.ts", "orchestrator.ts"]
      .map((f) => readFileSync(`src/lib/workforce-spine/${f}`, "utf8"))
      .join("\n");
    expect(source).not.toMatch(/employee_(sophia|alex|barnaby)|supervisorEmail|supervisorName|tokenMonthlyQuota|acousticPitchShift|maxAutonomousRefundUsd/);
    expect(source).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });

  it("resolves the acting employee from the workspace's active Registry hires", async () => {
    setSupportWorkforceForTesting(async (scope) => (scope ? activeSupportWorkforceForTesting(["inst_lead", "inst_other"]) : { state: "no_workspace" }));
    const lead = await WorkforceGovernance.resolveEmployee(SCOPE);
    expect(lead?.installationId).toBe("inst_lead");
    expect((await WorkforceGovernance.resolveEmployee(SCOPE, "inst_other"))?.id).toBe("inst_other");
    expect(await WorkforceGovernance.resolveEmployee(SCOPE, "employee_sophia")).toBeNull();
    expect(await WorkforceGovernance.resolveEmployee(undefined)).toBeNull();
  });

  it("answers no employee when Registry is unreadable or holds no hire", async () => {
    setSupportWorkforceForTesting(async () => ({ state: "unavailable" }));
    expect(await WorkforceGovernance.resolveEmployee(SCOPE)).toBeNull();
    setSupportWorkforceForTesting(async () => ({ state: "ready", employees: [], lead: null }));
    expect(await WorkforceGovernance.resolveEmployee(SCOPE)).toBeNull();
  });

  it("always routes refunds and destructive operations to a workspace admin", async () => {
    setSupportWorkforceForTesting(async () => activeSupportWorkforceForTesting(["inst_lead"]));
    const employee = (await WorkforceGovernance.resolveEmployee(SCOPE))!;
    expect(WorkforceGovernance.evaluateAutonomy(employee, "orderv8.refund").tier).toBe("requires_supervisor_approval");
    expect(WorkforceGovernance.evaluateAutonomy(employee, "account.terminate").tier).toBe("requires_supervisor_approval");
    expect(WorkforceGovernance.evaluateAutonomy(employee, "contractor.site_pin").tier).toBe("auto_allowed");
  });

  it("holds a refund for approval, naming the Registry hire", async () => {
    setSupportWorkforceForTesting(async () => activeSupportWorkforceForTesting(["inst_lead"]));
    const employee = (await WorkforceGovernance.resolveEmployee(SCOPE))!;
    const res = await WorkforceSpine.orchestrateAction({
      actionId: "act_test_refund",
      tenantId: "tenant_acme",
      employee,
      stream: "customers",
      operation: "orderv8.refund",
      payload: { amountUsd: 20 },
    });
    expect(res.status).toBe("held_for_human_approval");
    expect(res.output.status).toBe("pending_human_approval");
    expect(res.output.employee).toBe(employee.name);
  });

  it("builds a warm transfer packet from the caller's data and the Registry hire only", async () => {
    setSupportWorkforceForTesting(async () => activeSupportWorkforceForTesting(["inst_lead"]));
    const employee = (await WorkforceGovernance.resolveEmployee(SCOPE))!;
    const packet = WarmVoiceTransferEngine.buildTransferPacket({
      callSid: "CA_test_call_12345",
      callerNumber: "+18005550199",
      customerName: "Caller",
      tenantId: "tenant_acme",
      employee,
      sentimentScore: 0.38,
      issueSummary: "Disputed charge",
      suggestedAction: "Review the invoice",
    });
    expect(packet.summaryWhisper).toContain("38%");
    expect(packet.sipHeaders["X-ServiceV8-Tenant"]).toBe("tenant_acme");
    expect(packet.sipHeaders["X-ServiceV8-Employee"]).toBe(employee.name);
    expect(packet.sipHeaders["X-ServiceV8-Installation"]).toBe("inst_lead");
    expect(Object.keys(packet.sipHeaders).some((h) => /Supervisor|PitchShift/.test(h))).toBe(false);
  });
});
