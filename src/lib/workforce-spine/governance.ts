import type { AutonomyTier, WorkforceEmployeeIdentity } from "./types";
import { readSupportWorkforce, type RegistryScope, type SupportEmployee } from "@/lib/workforce/registry-workforce";

/**
 * Workforce Spine governance. There is no employee roster here: an action runs only for an active hire held by the
 * workspace's Registry installations (src/lib/workforce/registry-workforce.ts). No supervisor, quota, refund ceiling
 * or voice profile is invented: Registry carries none of them, so money and destructive operations always wait for a
 * workspace admin's approval, and model usage is metered by Forge Gateway against the shared credit pool.
 */
export class WorkforceGovernance {
  /** The identity the spine acts as: Registry's own name, role and installation for this hire. */
  static identityOf(employee: SupportEmployee): WorkforceEmployeeIdentity {
    return {
      id: employee.id,
      name: employee.name,
      role: employee.role,
      installationId: employee.installationId,
      ...(employee.hireId ? { hireId: employee.hireId } : {}),
      portraitUrl: employee.portraitUrl,
    };
  }

  /**
   * The active Registry hire to act as: the one asked for by installation id, else the workspace's lead.
   * Answers null without a Registry workspace, on a failed read, or when no such active hire exists.
   */
  static async resolveEmployee(
    scope: RegistryScope | undefined,
    employeeId?: string,
  ): Promise<WorkforceEmployeeIdentity | null> {
    const workforce = await readSupportWorkforce(scope);
    if (workforce.state !== "ready") return null;
    const active = workforce.employees.filter((e) => e.status === "active");
    const employee = employeeId
      ? active.find((e) => e.id === employeeId)
      : active.find((e) => e.lead) ?? null;
    return employee ? this.identityOf(employee) : null;
  }

  /** Autonomy tier for a requested operation. Refunds, credits and destructive operations always need approval. */
  static evaluateAutonomy(
    employee: WorkforceEmployeeIdentity,
    operation: string,
  ): { tier: AutonomyTier; reason: string } {
    if (operation === "orderv8.refund" || operation === "billing.credit") {
      return {
        tier: "requires_supervisor_approval",
        reason: `${employee.name} has no autonomous refund allowance in this workspace. Routed to a workspace admin for approval.`,
      };
    }

    if (operation === "contractor.site_pin" || operation === "site_access_pin") {
      return { tier: "auto_allowed", reason: "Autonomous lockbox security token issuance permitted." };
    }

    if (operation.includes("delete") || operation.includes("terminate") || operation.includes("revoke")) {
      return {
        tier: "requires_supervisor_approval",
        reason: `Destructive operation (${operation}) requires a workspace admin's approval.`,
      };
    }

    return { tier: "auto_allowed", reason: "Standard autonomous operation." };
  }
}
