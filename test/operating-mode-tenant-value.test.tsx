import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { isRuntimeHandoffSession } from "@/lib/auth-service";
import { canChangeOperatingMode, operatingModeLabel, tenantOperatingMode } from "@/lib/operating-mode";
import { PolicyEngine } from "@/lib/services/policy-engine";

describe("Runtime hand-off session", () => {
  it("is recognised by its source or workspace token", () => {
    expect(isRuntimeHandoffSession({ token: "workspace:1700000000", source: "runtime_handoff" })).toBe(true);
    expect(isRuntimeHandoffSession({ token: "workspace:1700000000" })).toBe(true);
    expect(isRuntimeHandoffSession({ token: "sv8_tk_example_1_x" })).toBe(false);
    expect(isRuntimeHandoffSession(null)).toBe(false);
  });
});

describe("AI operating mode shows the tenant's stored value", () => {
  function engineWithRow(row: Record<string, unknown> | undefined) {
    const session = { query: vi.fn(async () => (row ? [row] : [])) };
    const client = {
      withSystemSession: async (fn: (s: typeof session) => unknown) => fn({ query: vi.fn(async () => [{ exists: false }]) } as never),
      withTenantSession: async (_tenant: string, fn: (s: typeof session) => unknown) => fn(session),
    };
    return new PolicyEngine(client as never);
  }

  it("reports an unset mode as not configured instead of a default", async () => {
    const unset = await engineWithRow(undefined).getPolicy("tenant_new");
    expect(unset.operatingModeConfigured).toBe(false);
    expect(tenantOperatingMode(unset)).toBeNull();
    expect(operatingModeLabel(tenantOperatingMode(unset))).toBe("Not set");

    const copilot = await engineWithRow({ tenant_id: "tenant_x", mode: "copilot", raw_context_retention_hours: 48 }).getPolicy("tenant_x");
    expect(copilot.operatingModeConfigured).toBe(true);
    expect(operatingModeLabel(tenantOperatingMode(copilot))).toBe("Copilot");
  });

  it("never falls back to Autonomous", () => {
    expect(tenantOperatingMode(null)).toBeNull();
    expect(tenantOperatingMode({ operatingMode: "autonomous", operatingModeConfigured: false })).toBeNull();
    expect(tenantOperatingMode({ operatingMode: "autonomous", operatingModeConfigured: true })).toBe("autonomous");
    const page = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("const [operatingMode, setOperatingMode] = useState<TenantOperatingMode | null>(null);");
    expect(page).toContain("AI mode: Not set");
    // The header switch persists through the tenant policy instead of only changing local state.
    expect(page).toMatch(/handleChangeOperatingMode[\s\S]*action: "update"/);
  });

  it("lets only CX leads and administrators change it", () => {
    expect(canChangeOperatingMode("cx_lead")).toBe(true);
    expect(canChangeOperatingMode("superadmin")).toBe(true);
    for (const role of ["operator", "observer", "contractor", undefined]) expect(canChangeOperatingMode(role)).toBe(false);
  });
});
