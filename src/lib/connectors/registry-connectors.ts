/**
 * The connectors this workspace has, read from its Registry installations (owner platform rule 1: included
 * connectors arrive with the plan; paid and custom ones are added from Marketplace). Support keeps no connector
 * catalogue of its own: a connector is listed only while Registry holds it, by Registry's own name.
 */
import type { MarketplaceConnector } from "@/lib/types/marketplace-types";
import type { InstallationsReader, RegistryScope } from "@/lib/workforce/registry-workforce";
import { RegistrySupportAuthority } from "@/lib/service-app/runtime-access";
import { SUPPORT_CONNECTOR_VERTICALS } from "@/lib/voice/support-platform";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Pure: installation rows -> the workspace's connectors (active ones subscribed, others needing setup). */
export function supportConnectorsFrom(rows: readonly Row[], scope: RegistryScope, now = Date.now()): MarketplaceConnector[] {
  const seen = new Set<string>();
  const out: MarketplaceConnector[] = [];
  for (const row of rows) {
    if (row.productKind !== "connector_dependent" || row.accountId !== scope.accountId || row.tenantId !== scope.tenantId) continue;
    if (typeof row.verticalId !== "string" || !SUPPORT_CONNECTOR_VERTICALS.includes(row.verticalId)) continue;
    if (row.entitlementStatus !== "active") continue;
    if (typeof row.expiresAt === "string" && !(Date.parse(row.expiresAt) > now)) continue;
    const productId = text(row.productId);
    const name = text(row.productName) || text(row.displayName);
    if (!productId || !name || seen.has(productId)) continue;
    seen.add(productId);
    const ready = row.installationState === "active" && Array.isArray(row.missingCapabilities) && row.missingCapabilities.length === 0;
    out.push({
      id: productId, name, category: "connector", icon: "fi fi-rr-plug", description: "",
      tier: "included", isSubscribed: ready, status: ready ? "active" : "configuring",
      syncFrequencyMinutes: 0, eventsPerDay: 0, configFields: [],
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** One Registry read per connector vertical (runtime, supportv8); the untargeted roster read is refused to Support. */
const defaultReader: InstallationsReader = (accountId, tenantId) =>
  new RegistrySupportAuthority().installationsInVerticals(accountId, tenantId, SUPPORT_CONNECTOR_VERTICALS);

/** The workspace's connectors; [] with no Registry workspace (standalone) or when Registry cannot be read. */
export async function readSupportConnectors(scope: RegistryScope | undefined, reader: InstallationsReader = defaultReader): Promise<MarketplaceConnector[]> {
  if (!scope) return [];
  try { return supportConnectorsFrom(await reader(scope.accountId, scope.tenantId), scope); } catch { return []; }
}
