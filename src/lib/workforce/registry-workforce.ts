/**
 * Support's own AI employees, read from Registry (owner platform rules 1 and 5; app-workforce-and-access-v1 §5).
 *
 * Source of truth: servicev8-registry src/registry/plan-bundle.ts. Sophia is Support's one included lead
 * (`leadFor: ["supportv8"]`, product servicev8.ai-support-agent); Penelope also has a Support home but no product
 * yet, so Registry cannot hire her and she is never listed here until it can. Support keeps no catalogue, seed,
 * price or hire state of its own: an employee is listed only while the workspace's Registry installations hold
 * their hire (Collections #28 precedent: remove the literals, read Registry, the lead reads "Not added" when absent).
 *
 * The only fixed values are the lead's identity for the "Not added" card and the chat's set-up page, exactly as
 * plan-bundle.ts names her (handle `sophia`, "Sophia", "Support agent"); every listed hire takes Registry's name.
 */
import { RegistrySupportAuthority } from "@/lib/service-app/runtime-access";
import { SOPHIA_HIRE_VERTICALS, SOPHIA_PRODUCT_ID, SUPPORT_EMPLOYEE_VERTICALS, SUPPORT_VERTICAL_ID } from "@/lib/voice/support-platform";
import { portraitKey } from "@/lib/portraits";

import { SUPPORT_LEAD } from "@/lib/workforce/support-lead";

export { SUPPORT_LEAD };

export type SupportEmployeeStatus = "active" | "paused" | "setting_up";

export interface SupportEmployee {
  /** Registry installation id: the stable id of this hire in this workspace. */
  id: string;
  handle: string;
  name: string;
  role: string;
  productId: string;
  lead: boolean;
  status: SupportEmployeeStatus;
  installationId: string;
  /** Forge hire id; present only on an active hire. */
  hireId?: string;
  verticalId: string;
  /** A same-origin portrait path (canonical resolver). */
  portraitUrl: string;
}

export type SupportWorkforce =
  | { state: "ready"; employees: SupportEmployee[]; lead: SupportEmployee | null }
  /** Not opened from Runtime: there is no Registry workspace to read (standalone mode). */
  | { state: "no_workspace" }
  /** Registry could not be read. Never shown as "no employees". */
  | { state: "unavailable" };

export type RegistryScope = { accountId: string; tenantId: string };
type Row = Record<string, unknown>;
export type InstallationsReader = (accountId: string, tenantId: string) => Promise<Row[]>;

const PAUSED = new Set(["paused", "suspended"]);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function portraitPath(name: string, role: string, size = 80): string {
  return `/avatars/beaver-${portraitKey(name, role)}-${size}.webp`;
}

function leadsSupport(row: Row): boolean {
  return Array.isArray(row.leadFor) && row.leadFor.includes(SUPPORT_VERTICAL_ID);
}

/** Whether this installation row is one of Support's own employees (its lead, by Registry's `leadFor`, or Sophia's product). */
function isSupportEmployee(row: Row, scope: RegistryScope): boolean {
  return row.productKind === "ai_employee" && row.accountId === scope.accountId && row.tenantId === scope.tenantId
    && typeof row.verticalId === "string" && SOPHIA_HIRE_VERTICALS.includes(row.verticalId)
    && (leadsSupport(row) || row.productId === SOPHIA_PRODUCT_ID)
    && text(row.installationId).length > 0;
}

function statusOf(row: Row, now: number): SupportEmployeeStatus | null {
  const expires = row.expiresAt;
  if (typeof expires === "string" && !(Date.parse(expires) > now)) return null;
  const entitlement = text(row.entitlementStatus).toLowerCase();
  const installation = text(row.installationState).toLowerCase();
  if (PAUSED.has(entitlement) || PAUSED.has(installation)) return "paused";
  if (entitlement !== "active") return null;
  if (installation === "active") return text(row.hireId) ? "active" : "setting_up";
  if (installation === "provisioning" || installation === "") return "setting_up";
  return null;
}

/** Registry's name for the hire: the employee's own product name, else the listing title, split at " — ". */
function nameOf(row: Row): { name: string; role: string } {
  const own = text(row.productName) || text(row.displayName);
  const [name, ...rest] = own.split(" — ");
  return { name: (name ?? "").trim(), role: rest.join(" — ").trim() };
}

/** Pure: the workspace's installation rows -> Support's employees, the lead first. */
export function supportEmployeesFrom(rows: readonly Row[], scope: RegistryScope, now = Date.now()): SupportEmployee[] {
  const employees: SupportEmployee[] = [];
  for (const row of rows) {
    if (!isSupportEmployee(row, scope)) continue;
    const status = statusOf(row, now);
    if (!status) continue;
    const { name, role: listedRole } = nameOf(row);
    if (!name) continue;
    const lead = leadsSupport(row) || row.productId === SOPHIA_PRODUCT_ID;
    // The lead's Support home is plan-bundle's "Support agent" when the listing carries no role of its own.
    const role = listedRole || (row.productId === SOPHIA_PRODUCT_ID ? SUPPORT_LEAD.role : "");
    const handle = row.productId === SOPHIA_PRODUCT_ID ? SUPPORT_LEAD.handle : text(row.productId);
    employees.push({
      id: text(row.installationId), handle, name, role, productId: text(row.productId), lead, status,
      installationId: text(row.installationId), ...(status === "active" ? { hireId: text(row.hireId) } : {}),
      verticalId: text(row.verticalId), portraitUrl: portraitPath(name, role),
    });
  }
  // One hire per handle: an active one wins over a paused or setting-up one.
  const rank = { active: 0, paused: 1, setting_up: 2 } as const;
  const byHandle = new Map<string, SupportEmployee>();
  for (const e of employees.sort((a, b) => rank[a.status] - rank[b.status] || a.id.localeCompare(b.id))) {
    if (!byHandle.has(e.handle)) byHandle.set(e.handle, e);
  }
  return [...byHandle.values()].sort((a, b) => Number(b.lead) - Number(a.lead) || a.name.localeCompare(b.name));
}

/**
 * One Registry read per employee vertical (runtime, supportv8): Registry admits Support's client only for a read with
 * one selector and answers the untargeted account and tenant roster 401, which left the chat's lead `unavailable`.
 */
const defaultReader: InstallationsReader = (accountId, tenantId) =>
  new RegistrySupportAuthority().installationsInVerticals(accountId, tenantId, SUPPORT_EMPLOYEE_VERTICALS);

let workforceForTesting: ((scope: RegistryScope | undefined) => Promise<SupportWorkforce>) | null = null;

/** Tests only: answers every readSupportWorkforce call (pass null to restore Registry). */
export function setSupportWorkforceForTesting(fn: ((scope: RegistryScope | undefined) => Promise<SupportWorkforce>) | null): void {
  workforceForTesting = fn;
}

/** Tests only: a ready workforce whose active hires have these ids. */
export function activeSupportWorkforceForTesting(ids: readonly string[]): SupportWorkforce {
  const employees: SupportEmployee[] = ids.map((id, i) => ({
    id, handle: i === 0 ? SUPPORT_LEAD.handle : id, name: i === 0 ? SUPPORT_LEAD.name : id, role: i === 0 ? SUPPORT_LEAD.role : "AI employee",
    productId: i === 0 ? SOPHIA_PRODUCT_ID : id, lead: i === 0, status: "active", installationId: id, hireId: `hire_${id}`,
    verticalId: SUPPORT_VERTICAL_ID, portraitUrl: portraitPath(i === 0 ? SUPPORT_LEAD.name : id, ""),
  }));
  return { state: "ready", employees, lead: employees[0] ?? null };
}

/** The workspace's Support employees. No Registry scope (standalone): `no_workspace`. A failed read: `unavailable`. */
export async function readSupportWorkforce(
  scope: RegistryScope | undefined,
  reader: InstallationsReader = defaultReader,
  now = Date.now(),
): Promise<SupportWorkforce> {
  if (workforceForTesting && reader === defaultReader) return workforceForTesting(scope);
  if (!scope) return { state: "no_workspace" };
  try {
    const employees = supportEmployeesFrom(await reader(scope.accountId, scope.tenantId), scope, now);
    return { state: "ready", employees, lead: employees.find((e) => e.lead) ?? null };
  } catch {
    return { state: "unavailable" };
  }
}
