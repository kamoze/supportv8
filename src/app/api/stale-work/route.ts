import { NextRequest, NextResponse } from "next/server";
import { staleWorkSweeper } from "@/lib/services/stale-work-sweeper";
import { RequestAuthError, resolveRequestTenant } from "@/lib/auth/request-tenant";

// Both methods need a signed-in session; the workspace comes from that session,
// never from a query parameter or header the caller chooses.
function authError(error: unknown) {
  return error instanceof RequestAuthError
    ? NextResponse.json({ success: false, error: error.message }, { status: error.status })
    : null;
}

export async function GET(req: NextRequest) {
  let tenant: string;
  try {
    tenant = (await resolveRequestTenant(req, { requireAuthentication: true })).tenantSlug;
  } catch (error) {
    const denied = authError(error);
    if (denied) return denied;
    throw error;
  }
  const candidates = staleWorkSweeper.getCandidates(tenant);
  const dryRun = staleWorkSweeper.runDryRun(tenant);

  return NextResponse.json({
    success: true,
    data: {
      candidates,
      dryRun,
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const tenant = (await resolveRequestTenant(req, { requireAuthentication: true })).tenantSlug;
    // The sweep list exists only for the workspaces getCandidates serves; no other workspace may act on it.
    const own = new Set(staleWorkSweeper.getCandidates(tenant).map((c) => c.id));
    const body = await req.json();
    const { action, candidateId } = body;
    if (action === "execute_single" ? !own.has(candidateId) : own.size === 0) {
      return NextResponse.json({ success: false, error: "No such stale-work candidate in this workspace" }, { status: 404 });
    }

    if (action === "execute_single") {
      const result = await staleWorkSweeper.executeCandidateAction(candidateId);
      return NextResponse.json(result);
    } else if (action === "execute_all_safe") {
      const result = await staleWorkSweeper.executeAllSafeToClose();
      return NextResponse.json({
        success: true,
        message: `Successfully executed batch close on ${result.executedCount} safe candidates via Action Gateway.`,
        data: result,
      });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    const denied = authError(err);
    if (denied) return denied;
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Stale work execution failed" },
      { status: 400 }
    );
  }
}
