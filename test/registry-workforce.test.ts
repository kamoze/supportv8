// Owner platform rules 1 and 5 (Collections #28 precedent): Support's employees come from Registry only.
import { describe, expect, it } from "vitest";
import { readSupportWorkforce, supportEmployeesFrom } from "@/lib/workforce/registry-workforce";
import { supportConnectorsFrom } from "@/lib/connectors/registry-connectors";

const scope = { accountId: "acct_a", tenantId: "tenant_reg_a" };
const sophia = (over: Record<string, unknown> = {}) => ({
  accountId: "acct_a", tenantId: "tenant_reg_a", productKind: "ai_employee", productId: "servicev8.ai-support-agent",
  productName: "Sophia", verticalId: "runtime", leadFor: ["supportv8"], entitlementStatus: "active", installationState: "active",
  installationId: "inst_sophia", hireId: "hire_sophia", ...over,
});

describe("Support workforce from Registry", () => {
  it("lists Sophia as Support's lead, with her Support role, when Registry holds her active hire", () => {
    const [lead] = supportEmployeesFrom([sophia()], scope);
    expect(lead).toMatchObject({ handle: "sophia", name: "Sophia", role: "Support agent", lead: true, status: "active", hireId: "hire_sophia" });
    expect(lead!.portraitUrl).toMatch(/^\/avatars\/beaver-.*-80\.webp$/);
  });

  it("never invents an employee: no rows, other tenants, other apps' employees and expired hires list nothing", () => {
    expect(supportEmployeesFrom([], scope)).toEqual([]);
    expect(supportEmployeesFrom([sophia({ tenantId: "tenant_other" })], scope)).toEqual([]);
    expect(supportEmployeesFrom([sophia({ productId: "servicev8.ai-tasks-agent", leadFor: ["tasksv8"], productName: "Dexter" })], scope)).toEqual([]);
    expect(supportEmployeesFrom([sophia({ expiresAt: "2000-01-01T00:00:00.000Z" })], scope)).toEqual([]);
  });

  it("shows a paused or still-provisioning hire with its status, and keeps the active one when both exist", () => {
    expect(supportEmployeesFrom([sophia({ entitlementStatus: "suspended" })], scope)[0]!.status).toBe("paused");
    expect(supportEmployeesFrom([sophia({ hireId: "" })], scope)[0]!.status).toBe("setting_up");
    const both = supportEmployeesFrom([sophia({ installationId: "inst_old", entitlementStatus: "suspended" }), sophia()], scope);
    expect(both).toHaveLength(1);
    expect(both[0]!.status).toBe("active");
  });

  it("is no_workspace outside Runtime and unavailable (never empty) when Registry cannot be read", async () => {
    expect(await readSupportWorkforce(undefined)).toEqual({ state: "no_workspace" });
    expect(await readSupportWorkforce(scope, async () => { throw new Error("down"); })).toEqual({ state: "unavailable" });
    const ready = await readSupportWorkforce(scope, async () => [sophia()]);
    expect(ready.state === "ready" && ready.lead?.name).toBe("Sophia");
  });

  it("lists only connectors Registry holds for the workspace, with Registry's names", () => {
    const row = { accountId: "acct_a", tenantId: "tenant_reg_a", productKind: "connector_dependent", productId: "servicev8.connector.zendesk",
      productName: "Zendesk", verticalId: "runtime", entitlementStatus: "active", installationState: "active", installationId: "inst_z" };
    // Another tenant's, and another app's own bundle connector (knowledgev8), are not Support's.
    const connectors = supportConnectorsFrom([row, { ...row, tenantId: "tenant_other" },
      { ...row, verticalId: "knowledgev8", productId: "servicev8.connector.drive", productName: "Drive", installationId: "inst_d" }], scope);
    expect(connectors.map((c) => c.name)).toEqual(["Zendesk"]);
  });
});
