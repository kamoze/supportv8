import { NextRequest, NextResponse } from "next/server";
import { workforceManager } from "@/lib/workforce";
import { marketplaceService } from "@/lib/services/marketplace-service";
import { RequestAuthError, resolveRequestTenant } from "@/lib/auth/request-tenant";
import { canExecuteWorkforceAction } from "@/lib/platform/workforce";

export async function GET(req: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(req, { requireAuthentication: true });
    const hiredIds = new Set(
      marketplaceService.getWorkforceCatalog(tenant.tenantSlug)
        .filter((member) => member.isHired)
        .map((member) => member.id)
    );
    const members = workforceManager.getAll().filter((member) => hiredIds.has(member.id));
    return NextResponse.json({
      success: true,
      count: members.length,
      data: members,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: "Unable to load workforce" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(req, { requireAuthentication: true });
    const { action, memberId, task, employeeId, issueDescription } = await req.json();

    if (action === "hire") {
      return NextResponse.json(
        { success: false, error: "Hiring requires canonical Marketplace acquisition." },
        { status: 403 }
      );
    }

    if (action === "assign_work") {
      const targetId = memberId || employeeId;
      const executionCheck = canExecuteWorkforceAction({
        tenantSlug: tenant.tenantSlug,
        employeeId: targetId,
      });
      if (!executionCheck.allowed) {
        return NextResponse.json({ success: false, error: executionCheck.error }, { status: executionCheck.status });
      }
      const result = workforceManager.assignWork(targetId, issueDescription || task);
      return NextResponse.json({ success: result.success, message: result.message, supervisor: result.supervisor });
    }

    if (action === "delegate") {
      const targetId = memberId || employeeId;
      const executionCheck = canExecuteWorkforceAction({
        tenantSlug: tenant.tenantSlug,
        employeeId: targetId,
      });
      if (!executionCheck.allowed) {
        return NextResponse.json({ success: false, error: executionCheck.error }, { status: executionCheck.status });
      }
      const result = workforceManager.delegateTask(targetId, task);
      return NextResponse.json({ success: true, data: result });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    if (err instanceof RequestAuthError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Workforce action failed" },
      { status: 400 }
    );
  }
}
