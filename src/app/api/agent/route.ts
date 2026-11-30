import { NextRequest, NextResponse } from "next/server";
import { SupportAgenticEngine } from "@/lib/runtime/support-engine";
import { globalActionGateway } from "@/lib/runtime/action-gateway-client";
import { triageEngine } from "@/lib/services/triage-engine";
import { contextEngine } from "@/lib/services/context-engine";
import { policyEngine } from "@/lib/services/policy-engine";
import { sessionContext } from "@/lib/api/session-tenant";
import { defineTenantRef, evaluateAutonomy, parseAutonomyPolicy, type EngineContext } from "@servicev8/agentic-runtime";

export async function POST(req: NextRequest) {
  // The run acts on the signed-in workspace only.
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;

  try {
    const body = await req.json();
    const { mode = "copilot", message, customer, externalTicketId } = body;

    if (typeof message !== "string" || !message.trim() || !customer?.id) {
      return NextResponse.json(
        { success: false, error: "'message' and 'customer.id' are required" },
        { status: 400 }
      );
    }

    // 1. Triage & Context
    const triage = triageEngine.classify(message, customer.tier);
    const interactionId = `int_${Date.now().toString().slice(-6)}`;
    const contextSnapshot = contextEngine.assembleContext(interactionId, customer, message);

    // 2. Build Engine instance
    const engine = new SupportAgenticEngine({
      mode,
      externalTicketId,
      source: "zendesk",
      customer,
      message,
      sentiment: (triage.sentiment as any) || "neutral",
      intent: triage.intent,
      category: triage.category,
      confidence: triage.confidence,
    });

    const tenantRef = defineTenantRef({
      tenantId: ctx.tenantId,
      tenantDomain: `${ctx.tenantSlug}.servicev8.internal`,
    });

    // 3. Engine run context. The narration is a fixed summary of the triage result, not model output.
    const engineCtx: EngineContext = {
      tenant: tenantRef,
      instanceId: `support_agent_${ctx.tenantSlug}`,
      tuning: {},
      narrate: async () => {
        return `supportV8 ${mode.toUpperCase()} assessment for ${customer.name || customer.id}: Identified category '${triage.category}' with ${(triage.confidence * 100).toFixed(0)}% confidence. Recommended ${triage.routingRecommendation.toUpperCase()}.`;
      },
    };

    const resolution = await engine.run(engineCtx);

    // 4. Autonomy Evaluation for each proposal, against this workspace's stored policy
    // If the policy cannot be read, fall back to the most restrictive threshold.
    const policy = await policyEngine.getPolicy(ctx.tenantId).catch(() => null);
    const autonomyPolicy =
      parseAutonomyPolicy({ autoExecuteMaxRisk: policy?.autonomyThreshold ?? "read" }, `tenant:${ctx.tenantId}`) ||
      { autoExecuteMaxRisk: "read" as const, source: "default:fallback" };
    const registry = globalActionGateway.getRegistry();

    const evaluatedProposals = [];
    for (const proposal of resolution.proposals || []) {
      const op = registry.get(proposal.operationId);
      const decision = evaluateAutonomy({
        grants: ["ticket:write", "billing:refund", "account:admin", "comms:broadcast", "knowledge:write"],
        risk: op.risk,
        requiredScope: op.requiredScope,
        policy: autonomyPolicy,
        preApproved: [],
        proposal,
      });

      let dispatchResult = null;
      if (decision.outcome === "execute" && mode === "autonomous") {
        dispatchResult = await globalActionGateway.requestAction({
          tenantId: ctx.tenantId,
          actor: {
            id: "ai_employee_01",
            type: "ai_employee",
            name: "Support AI Employee",
          },
          operationId: proposal.operationId,
          input: proposal.input,
        });
      }

      evaluatedProposals.push({
        proposal,
        operationSummary: op.summary,
        risk: op.risk,
        decision,
        dispatched: !!dispatchResult,
        dispatchResult,
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        mode,
        triage,
        contextSnapshot,
        resolution,
        evaluatedProposals,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Agent run failed" },
      { status: 400 }
    );
  }
}
