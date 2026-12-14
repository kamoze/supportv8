import { NextResponse } from "next/server";
import { KnowledgeV8Client, GrowthV8Client, DominionClient } from "@/lib/services/interservice-client";
import { sessionContext } from "@/lib/api/session-tenant";

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// Signed-in workspace only. The tenant is the verified session's, never one named in the body or query, and the
// mesh's internal addresses are not served to callers.
export async function GET(request: Request) {
  const ctx = await sessionContext(request);
  if (ctx instanceof NextResponse) return ctx;
  return NextResponse.json({
    status: "mesh_online",
    services: ["knowledgev8", "growthv8", "dominion"],
    temporal: { enabled: Boolean(process.env.TEMPORAL_ADDRESS) },
    timestamp: new Date().toISOString(),
  });
}

export async function POST(request: Request) {
  const ctx = await sessionContext(request);
  if (ctx instanceof NextResponse) return ctx;
  const tenantId = ctx.tenantId;
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, any>;
    const { targetService } = body;
    const payload = body.payload && typeof body.payload === "object" ? body.payload : {};

    if (!targetService) {
      return NextResponse.json({ error: "targetService is required" }, { status: 400 });
    }

    // Order and refund actions are not dispatched from here: they run through the Workforce Spine as the
    // workspace's own Registry hire, with a workspace admin's approval for money.
    if (targetService === "forge_symphony" || targetService === "temporal_orchestrate") {
      return NextResponse.json({ error: "Actions run through the Workforce Spine." }, { status: 403 });
    }

    let result;
    if (targetService === "knowledgev8") {
      const query = text(payload.query);
      if (!query) return NextResponse.json({ error: "payload.query is required" }, { status: 400 });
      result = await KnowledgeV8Client.searchEmbeddings({ tenantId, query, stream: payload.stream });
    } else if (targetService === "growthv8") {
      const customerEmail = text(payload.email);
      if (!customerEmail) return NextResponse.json({ error: "payload.email is required" }, { status: 400 });
      result = await GrowthV8Client.attributeSupportInteraction({
        tenantId,
        customerEmail,
        sentimentScore: typeof payload.sentimentScore === "number" ? payload.sentimentScore : 0.8,
        issueUrgency: payload.urgency || "normal",
      });
    } else if (targetService === "dominion") {
      result = await DominionClient.emitAlert({
        tenantId,
        severity: payload.severity || "medium",
        title: text(payload.title) || "Support Ticket Incident Event",
        description: text(payload.description) || "Automated telemetry signal",
      });
    } else {
      return NextResponse.json({ error: "Unknown target service" }, { status: 400 });
    }

    return NextResponse.json({ success: true, result });
  } catch {
    return NextResponse.json({ error: "Inter-service dispatch failed" }, { status: 500 });
  }
}
