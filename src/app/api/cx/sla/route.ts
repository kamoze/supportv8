import { NextRequest, NextResponse } from "next/server";
import { slaEngine } from "@/lib/services/sla-engine-service";
import { sessionTenant } from "@/lib/api/session-tenant";

export async function GET(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  return NextResponse.json({
    success: true,
    data: slaEngine.getSlaOverview(tenant),
  });
}

export async function POST(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  try {
    const body = await req.json();
    const { ticketId, assignee, assigneeType, escalationReason, priority } = body;
    if (!ticketId || !assignee) {
      return NextResponse.json({ success: false, error: "ticketId and assignee are required" }, { status: 400 });
    }
    if (!slaEngine.getSlaOverview(tenant).tickets.some((t) => t.ticketId === ticketId || t.externalId === ticketId)) {
      return NextResponse.json({ success: false, error: "No such open ticket in this workspace" }, { status: 404 });
    }

    const result = slaEngine.escalateAtRiskTicket(tenant, {
      ticketId,
      assignee,
      assigneeType,
      escalationReason,
      priority,
    });

    return NextResponse.json({
      success: true,
      message: result.message,
      data: result.ticket,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "SLA action failed" },
      { status: 500 }
    );
  }
}
