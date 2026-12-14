import { NextRequest, NextResponse } from "next/server";
import { voiceService } from "@/lib/voice/voice-service";
import { sessionContext } from "@/lib/api/session-tenant";
import type { VoiceProvisioningRequest, VoicePermissionScope } from "@/lib/voice/types";

// Every method acts on the signed-in workspace's own voice configs only.
function ownsConfig(tenantId: string, configId: string): boolean {
  return voiceService.getPhoneConfigs(tenantId).some((c) => c.id === configId);
}

const notFound = () =>
  NextResponse.json({ success: false, error: "No such voice config in this workspace" }, { status: 404 });

export async function GET(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  const configs = voiceService.getPhoneConfigs(ctx.tenantId);
  return NextResponse.json({
    success: true,
    count: configs.length,
    data: configs,
  });
}

export async function POST(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const body = await req.json();
    const { action, configId } = body;

    // 1. Save a new voice agent configuration
    if (action === "provision") {
      const provisioningReq: VoiceProvisioningRequest = {
        tenantId: ctx.tenantId,
        employeeId: body.employeeId,
        employeeName: typeof body.employeeName === "string" ? body.employeeName.slice(0, 120) : undefined,
        provider: body.provider || "vapi",
        phoneNumber: body.phoneNumber,
        phoneMode: body.phoneMode,
        voiceId: body.voiceId,
        systemPrompt: body.systemPrompt,
        firstMessage: body.firstMessage,
        minVerificationLevel: body.minVerificationLevel,
        permissionScopes: body.permissionScopes as VoicePermissionScope[],
      };

      if (!provisioningReq.employeeId) {
        return NextResponse.json(
          { success: false, error: "employeeId is required to match remote voice agent with local AI employee" },
          { status: 400 }
        );
      }
      if (!provisioningReq.phoneNumber) {
        return NextResponse.json(
          { success: false, error: "phoneNumber is required for voice telephony binding" },
          { status: 400 }
        );
      }

      const result = await voiceService.provisionVoiceAgent(provisioningReq);
      return NextResponse.json(result);
    }

    if (action === "sync" || action === "update_permissions" || action === "update" || action === "delete") {
      if (!configId) {
        return NextResponse.json({ success: false, error: "configId is required" }, { status: 400 });
      }
      if (!ownsConfig(ctx.tenantId, configId)) return notFound();
    }

    // 2. Re-Sync Remote Provider Configuration
    if (action === "sync") {
      return NextResponse.json(await voiceService.syncVoiceAgent(configId));
    }

    // 3. Update Permissions Scope
    if (action === "update_permissions") {
      if (!Array.isArray(body.permissionScopes)) {
        return NextResponse.json({ success: false, error: "permissionScopes array required" }, { status: 400 });
      }
      const result = voiceService.updatePermissions(configId, body.permissionScopes as VoicePermissionScope[]);
      return NextResponse.json({
        success: result.success,
        message: "Voice bot permission scopes updated successfully.",
        config: result.config,
      });
    }

    // 4. Update Voice Agent
    if (action === "update") {
      return NextResponse.json(voiceService.updateVoiceAgent(configId, body.updates || body));
    }

    // 5. Delete Voice Agent
    if (action === "delete") {
      return NextResponse.json(voiceService.deleteVoiceAgent(configId));
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Voice provisioning request failed" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const body = await req.json();
    const { configId, ...updates } = body;
    if (!configId) {
      return NextResponse.json({ success: false, error: "configId is required" }, { status: 400 });
    }
    if (!ownsConfig(ctx.tenantId, configId)) return notFound();
    return NextResponse.json(voiceService.updateVoiceAgent(configId, updates));
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Voice agent update failed" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const { searchParams } = new URL(req.url);
    const configId = searchParams.get("configId");
    if (!configId) {
      return NextResponse.json({ success: false, error: "configId is required" }, { status: 400 });
    }
    if (!ownsConfig(ctx.tenantId, configId)) return notFound();
    return NextResponse.json(voiceService.deleteVoiceAgent(configId));
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Voice agent deletion failed" },
      { status: 500 }
    );
  }
}
