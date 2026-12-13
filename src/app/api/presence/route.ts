import { NextResponse } from "next/server";
import { resolveRequestTenant } from "@/lib/auth/request-tenant";
import { requireAccountIdentity } from "@/lib/auth/account-members";
import { staffPresence } from "@/lib/chat/staff-presence";
import { readSupportWorkforce } from "@/lib/workforce/registry-workforce";
import { accountError, requireSameOrigin } from "@/lib/auth/account-error";

export async function GET(request: Request) {
  try {
    const ctx = await resolveRequestTenant(request, { requireAuthentication: true });
    requireAccountIdentity(ctx);
    const staff = await staffPresence.list(ctx.tenantId);
    // Support's employees as Registry holds them; none when not opened from Runtime or Registry is unreadable.
    const workforce = await readSupportWorkforce(ctx.registry ? { accountId: ctx.registry.accountId, tenantId: ctx.registry.tenantId } : undefined);
    const employees = (workforce.state === "ready" ? workforce.employees : [])
      .filter(employee => employee.status === "active")
      .map(employee => ({ id: employee.id, name: employee.name, kind: "ai", role: employee.role }));
    return NextResponse.json({ success: true, staff, employees });
  } catch (error) { return accountError(error); }
}
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const ctx = await resolveRequestTenant(request, { requireAuthentication: true });
    await staffPresence.heartbeat(ctx);
    return NextResponse.json({ success: true });
  } catch (error) { return accountError(error); }
}
