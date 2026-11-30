import { NextRequest, NextResponse } from "next/server";
import { verticalClients, type VerticalTarget } from "@/lib/verticals/vertical-clients";
import { sessionContext } from "@/lib/api/session-tenant";

export async function GET(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;

  const verticals = await verticalClients.getVerticalsStatus();
  return NextResponse.json({
    success: true,
    count: verticals.length,
    data: verticals,
  });
}

export async function POST(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;

  try {
    const body = await req.json();
    const { vertical, operation, payload } = body;

    if (!vertical || !operation) {
      return NextResponse.json(
        { success: false, error: "'vertical' and 'operation' are required" },
        { status: 400 }
      );
    }

    const result = await verticalClients.dispatch({
      vertical: vertical as VerticalTarget,
      operation,
      payload: payload || {},
      tenantSlug: ctx.tenantSlug,
    });

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error, data: result }, { status: 503 });
    }

    return NextResponse.json({
      success: true,
      message: `Operation '${operation}' dispatched to ${String(vertical).toUpperCase()}`,
      data: result,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Vertical dispatch failed" },
      { status: 500 }
    );
  }
}
