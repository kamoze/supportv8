import { NextRequest, NextResponse } from "next/server";
import { RequestAuthError, resolveRequestTenant } from "@/lib/auth/request-tenant";
import { marketplaceService } from "@/lib/services/marketplace-service";

function creditError(error: unknown) {
  if (error instanceof RequestAuthError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  return NextResponse.json(
    { success: false, error: error instanceof Error ? error.message : "Credit operation failed" },
    { status: 400 },
  );
}

export async function GET(req: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(req, { requireAuthentication: true });
    if (tenant.runtimeLinked && tenant.accountId) {
      await marketplaceService.syncForgeAccountPool(tenant.accountId).catch(() => null);
    }
    const credits = marketplaceService.getCredits(tenant.tenantSlug, tenant);
    return NextResponse.json({
      success: true,
      data: {
        credits,
        currency: "USD",
        provider: "forgegw",
      },
    });
  } catch (error) {
    return creditError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(req, { requireAuthentication: true });
    if (tenant.runtimeLinked && tenant.accountId) {
      await marketplaceService.syncForgeAccountPool(tenant.accountId).catch(() => null);
    }
    const body = await req.json();
    const { action, amount, reason } = body;

    if (action === "deduct") {
      const result = marketplaceService.deductCredits(
        amount || 0,
        reason || "API credit deduction",
        tenant.tenantSlug,
        { accountId: tenant.accountId, runtimeLinked: tenant.runtimeLinked }
      );
      return NextResponse.json({
        success: true,
        message: `Deducted ${result.deducted} ForgeGW Credits. Balance: ${result.remaining}`,
        data: result,
      });
    }

    if (action === "add" || action === "topup" || action === "set") {
      return NextResponse.json(
        { success: false, error: "Credit grants and mutations require canonical Forge billing operations." },
        { status: 403 }
      );
    }

    return NextResponse.json({ success: false, error: "Invalid credit action. Use 'deduct', 'add', or 'set'" }, { status: 400 });
  } catch (error: unknown) {
    return creditError(error);
  }
}
