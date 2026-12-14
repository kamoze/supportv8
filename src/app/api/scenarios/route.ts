import { NextRequest, NextResponse } from "next/server";
import { resolveRequestTenant } from "@/lib/auth/request-tenant";
import {
  listScenarioConfigs,
  saveScenarioConfig,
  startScenarioRun,
  getScenarioConfig,
  isScenarioAcquiredForTenant,
  getAcquiredScenarioForTenant,
  getScenarioRunByIdempotencyKey,
} from "@/lib/platform/scenarios";

import { readSupportWorkforce } from "@/lib/workforce/registry-workforce";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(request);
    const configs = listScenarioConfigs(tenant.tenantSlug);
    return NextResponse.json({ success: true, data: configs });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Unauthorized" },
      { status: 401 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const tenant = await resolveRequestTenant(request);
    const body = await request.json();
    const { action } = body;

    if (action === "save") {
      const participants = (Array.isArray(body.participants) ? body.participants : []).map((p: any) =>
        typeof p === "string" ? { employeeId: p, role: "operator" } : p
      );
      const saved = saveScenarioConfig({
        id: body.id,
        tenantSlug: tenant.tenantSlug,
        scenarioId: body.scenarioId,
        name: body.name,
        participants,
        parameters: body.parameters || body.rules || {},
        tags: body.tags,
      });
      return NextResponse.json({ success: true, data: saved });
    }

    if (action === "run") {
      const config = getScenarioConfig(tenant.tenantSlug, body.configId);
      if (!config) {
        return NextResponse.json(
          { success: false, error: "Access denied to requested scenario config." },
          { status: 403 }
        );
      }

      // Catalog scenario check: unacquired scenario or scenario lacking dispatch authority cannot run
      if (!isScenarioAcquiredForTenant(tenant.tenantSlug, config.scenarioId)) {
        return NextResponse.json(
          {
            success: false,
            error: `Scenario '${config.scenarioId}' is not acquired for tenant '${tenant.tenantSlug}' or lacks workflow dispatch authority.`,
          },
          { status: 403 }
        );
      }

      // Participants are the workspace's active employees as Registry holds them, never a local list.
      const workforce = await readSupportWorkforce(
        tenant.registry ? { accountId: tenant.registry.accountId, tenantId: tenant.registry.tenantId } : undefined,
      );
      const hiredEmployees = workforce.state === "ready"
        ? workforce.employees.filter((employee) => employee.status === "active").map((employee) => employee.id)
        : [];
      const unverifiedParticipants = config.participants.filter((p) => !hiredEmployees.includes(p.employeeId));
      if (unverifiedParticipants.length > 0) {
        return NextResponse.json(
          {
            success: false,
            error: `Participants not verified or hired for tenant: ${unverifiedParticipants.map((p) => p.employeeId).join(", ")}`,
          },
          { status: 403 }
        );
      }

      // Pre-dispatch: check that all required participants are currently hired in active hires
      const missingParticipants = config.participants.filter(
        (p) => !hiredEmployees.includes(p.employeeId)
      );
      if (missingParticipants.length > 0) {
        return NextResponse.json(
          {
            success: false,
            error: `Missing required participants: ${missingParticipants.map((m) => m.employeeId).join(", ")}`,
          },
          { status: 409 }
        );
      }

      // Pre-dispatch: check durable operation / idempotency cache before contacting execution owner
      if (body.idempotencyKey) {
        const existingRun = getScenarioRunByIdempotencyKey(tenant.tenantSlug, body.idempotencyKey);
        if (existingRun) {
          if (existingRun.configId !== body.configId) {
            return NextResponse.json(
              {
                success: false,
                error: "Conflicting configId for idempotency key replay.",
              },
              { status: 409 }
            );
          }
          return NextResponse.json(
            {
              success: true,
              data: existingRun,
            },
            { status: 200 }
          );
        }
      }

      const acquired = getAcquiredScenarioForTenant(tenant.tenantSlug, config.scenarioId);
      let executionStatus: "running" | "unavailable" | "failed" = "running";
      let failureReason: string | undefined;

      // Contact execution owner dispatcher if configured
      if (acquired?.dispatcherId) {
        try {
          const dispatchUrl =
            process.env.WORKFLOW_DISPATCH_URL ||
            `https://dispatch.servicev8.internal/api/v1/scenarios/${config.scenarioId}/dispatch`;
          const res = await fetch(dispatchUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-ServiceV8-Tenant": tenant.tenantSlug,
              "X-ServiceV8-Dispatcher": acquired.dispatcherId,
            },
            body: JSON.stringify({
              scenarioId: config.scenarioId,
              configId: body.configId,
              revision: config.revision,
              participants: config.participants,
              assignedConnectors: acquired.assignedConnectors,
              idempotencyKey: body.idempotencyKey,
            }),
          });
          if (!res.ok) {
            executionStatus = "unavailable";
            failureReason = `Execution owner rejected dispatch (${res.status})`;
          } else {
            const data = await res.json().catch(() => ({}));
            if (data?.status === "accepted" || data?.status === "running") {
              executionStatus = "running";
            } else if (data?.status === "pending") {
              executionStatus = "unavailable";
              failureReason = "Execution owner dispatch pending";
            } else if (data?.status === "rejected") {
              executionStatus = "failed";
              failureReason = data?.reason || "Execution owner rejected scenario execution";
            } else {
              executionStatus = "unavailable";
              failureReason = "Execution owner returned invalid dispatch receipt";
            }
          }
        } catch (err: any) {
          executionStatus = "unavailable";
          failureReason = err?.message || "Execution owner unavailable";
        }
      }

      const runResult = startScenarioRun({
        tenantSlug: tenant.tenantSlug,
        configId: body.configId,
        activeHires: hiredEmployees,
        idempotencyKey: body.idempotencyKey,
        requireAcquisition: true,
        executionStatus,
        failureReason,
      });
      return NextResponse.json(
        { success: runResult.success, data: runResult.run, error: runResult.error },
        { status: runResult.status }
      );
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Internal error";
    if (msg.includes("Cross-tenant") || msg.includes("denied")) {
      return NextResponse.json({ success: false, error: msg }, { status: 403 });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 400 });
  }
}
