import { NextRequest, NextResponse } from "next/server";
import { customerHealth } from "@/lib/services/customer-health-service";
import { sessionTenant } from "@/lib/api/session-tenant";

export async function GET(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  return NextResponse.json({
    success: true,
    data: customerHealth.getHealthRadar(tenant),
  });
}

export async function POST(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  try {
    const { accountId } = await req.json();
    if (!accountId) {
      return NextResponse.json({ success: false, error: "accountId is required" }, { status: 400 });
    }
    if (!customerHealth.getHealthRadar(tenant).accounts.some((a) => a.accountId === accountId)) {
      return NextResponse.json({ success: false, error: "No such account in this workspace" }, { status: 404 });
    }

    const result = customerHealth.triggerVipOutreach(tenant, accountId);
    return NextResponse.json({
      success: true,
      message: result.message,
      data: result,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Outreach action failed" },
      { status: 500 }
    );
  }
}
