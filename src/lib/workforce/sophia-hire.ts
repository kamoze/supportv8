/**
 * Sophia's active, metered hire for one workspace: the rule Sophia's Agent Messaging answerer already uses
 * (src/lib/sophia-messaging/start.ts sophiaRunnerSteps.findHire). Registry must hold exactly one active Sophia
 * installation with a hire id for this account and tenant, and Forge Gateway's own record of that hire must agree
 * (this workspace's domain, active, in the vertical Registry holds it in) before any model call is made with it.
 *
 * The instance id it returns is what Forge Gateway meters every completion against, so each answer is deducted
 * from the workspace's shared credits by Forge, never by Support.
 */
import { ForgeGateway, forgeGatewayConfigFromEnv, type HiredInstance } from "@/lib/agentic-runtime/gateway/forge-gateway";
import { RegistrySupportAuthority } from "@/lib/service-app/runtime-access";
import { activeSophiaHire, sophiaHireInstallations } from "@/lib/sophia-messaging/hire";

export type SophiaHireScope = { accountId: string; tenantId: string; tenantDomain: string };
export type SophiaHire = { instanceId: string; verticalId: string; hire: HiredInstance };

export interface SophiaHireDeps {
  installations(accountId: string, tenantId: string): Promise<Record<string, unknown>[]>;
  forge: Pick<ForgeGateway, "getHire">;
}

/** null: Sophia is not hired and active here. Throws when Registry or Forge cannot be read (never "not hired"). */
export async function findActiveSophiaHire(scope: SophiaHireScope, deps: SophiaHireDeps, now = Date.now()): Promise<SophiaHire | null> {
  const hire = activeSophiaHire(await deps.installations(scope.accountId, scope.tenantId), scope, now);
  if (!hire) return null;
  const forgeHire = await deps.forge.getHire(scope.tenantDomain, hire.hireId);
  if (!forgeHire) throw new Error("forge_hire_unreadable");
  return forgeHire.instanceId === hire.hireId && forgeHire.tenantId === scope.tenantDomain && forgeHire.status === "active"
    && forgeHire.vertical === hire.verticalId ? { instanceId: hire.hireId, verticalId: hire.verticalId, hire: forgeHire } : null;
}

/** The default wiring: Support's Registry reader and its own Forge model client, or null when Forge is not configured. */
export function defaultSophiaHireDeps(): (SophiaHireDeps & { forge: ForgeGateway }) | null {
  const config = forgeGatewayConfigFromEnv();
  if (!config) return null;
  const authority = new RegistrySupportAuthority();
  return { installations: (a, t) => sophiaHireInstallations((x, y, v) => authority.installationsInVertical(x, y, v), a, t), forge: new ForgeGateway(config) };
}
