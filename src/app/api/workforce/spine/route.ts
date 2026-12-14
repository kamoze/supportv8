import { NextRequest, NextResponse } from "next/server";
import { WorkforceSpine } from "@/lib/workforce-spine/orchestrator";
import { WarmVoiceTransferEngine } from "@/lib/workforce-spine/voice-transfer";
import { WorkforceGovernance } from "@/lib/workforce-spine/governance";
import { RequestAuthError, resolveRequestTenant } from "@/lib/auth/request-tenant";

function workforceError(error: unknown) {
  if (error instanceof RequestAuthError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  return NextResponse.json({ success: false, error: "Workforce Spine request failed" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    await resolveRequestTenant(request, { requireAuthentication: true });
    // No per-employee usage is recorded here, so none is reported.
    const employees: never[] = [];

    return NextResponse.json({
      success: true,
      spine: "ServiceV8 Workforce Spine",
      architecture: {
        pillar1: "Identity & Governance (Personas, Quotas, Autonomy)",
        pillar2: "Temporal State & Execution Engine",
        pillar3: "Omnichannel Ingress & Warm Voice Transfer",
        pillar4: "Tool Execution & KnowledgeV8 Bi-Directional Audit Sync",
      },
      employees,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return workforceError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(request, { requireAuthentication: true });
    const body = await request.json();
    const { actionType, employeeId } = body;
    const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
    // The acting employee is the workspace's own active Registry hire, never a roster entry.
    const employee = typeof employeeId === "string" && employeeId
      ? await WorkforceGovernance.resolveEmployee(
          tenant.registry ? { accountId: tenant.registry.accountId, tenantId: tenant.registry.tenantId } : undefined,
          employeeId,
        )
      : null;
    if (!employee) {
      return NextResponse.json(
        { success: false, error: "No AI employee is hired for this workspace." },
        { status: 409 },
      );
    }

    if (actionType === "warm_voice_transfer") {
      // The transfer packet carries only what the caller supplied.
      if (!payload.callSid || !payload.callerNumber || !payload.customerName || !payload.issueSummary || typeof payload.sentimentScore !== "number") {
        return NextResponse.json(
          { success: false, error: "callSid, callerNumber, customerName, issueSummary and sentimentScore are required." },
          { status: 400 },
        );
      }
      const packet = WarmVoiceTransferEngine.buildTransferPacket({
        callSid: payload.callSid,
        callerNumber: payload.callerNumber,
        customerName: payload.customerName,
        tenantId: tenant.tenantId,
        employee,
        sentimentScore: payload.sentimentScore,
        issueSummary: payload.issueSummary,
        suggestedAction: payload.suggestedAction || "",
      });
      return NextResponse.json({ success: true, mode: "warm_voice_transfer", packet });
    }

    if (!payload.operation || !payload.data) {
      return NextResponse.json(
        { success: false, error: "payload.operation and payload.data are required." },
        { status: 400 },
      );
    }
    const actionResult = await WorkforceSpine.orchestrateAction({
      actionId: `act_spine_${Date.now()}`,
      tenantId: tenant.tenantId,
      employee,
      stream: payload.stream || "customers",
      operation: payload.operation,
      payload: payload.data,
    });

    return NextResponse.json({ success: true, mode: "workforce_action_orchestrated", actionResult });
  } catch (error) {
    return workforceError(error);
  }
}
