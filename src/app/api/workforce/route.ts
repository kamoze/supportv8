import { NextRequest, NextResponse } from "next/server";
import { RequestAuthError, resolveRequestTenant } from "@/lib/auth/request-tenant";
import { readSupportWorkforce, SUPPORT_LEAD, portraitPath } from "@/lib/workforce/registry-workforce";

/**
 * Support's AI employees, read from Registry only (servicev8-registry plan-bundle.ts: Sophia is Support's lead).
 * `data` lists the hires Registry holds; `lead` is the lead's identity and whether she is added, so the
 * Employees page shows her "Not added" card when Registry holds no hire for her (Collections #28 precedent).
 */
export async function GET(req: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(req, { requireAuthentication: true });
    const scope = tenant.registry ? { accountId: tenant.registry.accountId, tenantId: tenant.registry.tenantId } : undefined;
    const workforce = await readSupportWorkforce(scope);
    if (workforce.state === "unavailable") {
      return NextResponse.json({ success: false, error: "Your employees could not be loaded. Please try again." }, { status: 503 });
    }
    const employees = workforce.state === "ready" ? workforce.employees : [];
    const data = employees.map((e) => ({
      id: e.id,
      handle: e.handle,
      name: e.name,
      role: e.role,
      lead: e.lead,
      level: "ai_employee" as const,
      hired: true,
      status: e.status,
      canReceiveDirectWork: e.status === "active",
      avatarUrl: e.portraitUrl,
      productId: e.productId,
    }));
    const leadAdded = employees.some((e) => e.lead);
    return NextResponse.json({
      success: true,
      count: data.length,
      data,
      workspace: workforce.state === "ready",
      lead: {
        handle: SUPPORT_LEAD.handle,
        name: SUPPORT_LEAD.name,
        role: SUPPORT_LEAD.role,
        avatarUrl: portraitPath(SUPPORT_LEAD.name, SUPPORT_LEAD.role),
        added: leadAdded,
      },
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: "Unable to load workforce" }, { status: 500 });
  }
}

/**
 * Support keeps no local hire, assignment or delegation state (owner, 2026-11-27): employees are hired through
 * Runtime's plan or Marketplace, and work reaches them through tickets and the AgenticOS chat.
 */
export async function POST(req: NextRequest) {
  try {
    await resolveRequestTenant(req, { requireAuthentication: true });
    return NextResponse.json(
      { success: false, error: "Employees are added in Runtime. Give them work from a ticket or ask them in Chat." },
      { status: 403 }
    );
  } catch (err: unknown) {
    if (err instanceof RequestAuthError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, error: "Workforce action failed" }, { status: 400 });
  }
}
