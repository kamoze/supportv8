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
    const { action } = body;

    // Credits are deducted only by Forge Gateway when it meters a model call (owner, 2026-12-13).
    if (action === "deduct") {
      return NextResponse.json(
        { success: false, error: "Credits are deducted by Forge Gateway when work is metered, never by Support." },
        { status: 403 }
      );
    }

    if (action === "add" || action === "topup" || action === "set") {
      return NextResponse.json(
        { success: false, error: "Credit grants and mutations require canonical Forge billing operations." },
        { status: 403 }
      );
    }

    return NextResponse.json({ success: false, error: "Invalid credit action. Credits are read-only here." }, { status: 400 });
  } catch (error: unknown) {
    return creditError(error);
  }
}
