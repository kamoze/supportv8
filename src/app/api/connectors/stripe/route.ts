import { NextRequest, NextResponse } from "next/server";
import { stripeConnector } from "@/lib/connectors/stripe-connector";
import { sessionContext } from "@/lib/api/session-tenant";

export async function GET(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;

  const { searchParams } = new URL(req.url);
  const term = searchParams.get("email") || searchParams.get("id");
  const status = stripeConnector.getStatus();

  if (term) {
    const lookup = await stripeConnector.lookupCustomer(term);
    if (!lookup.found) {
      return NextResponse.json(
        { success: false, status, customer: null, reason: lookup.reason, error: lookup.message },
        { status: lookup.reason === "not_found" ? 404 : lookup.reason === "not_connected" ? 503 : 502 }
      );
    }
    return NextResponse.json({ success: true, status, customer: lookup.customer });
  }

  return NextResponse.json({
    success: true,
    status,
  });
}

export async function POST(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;

  try {
    const body = await req.json().catch(() => ({}));
    const { action = "test_connection", payload = {} } = body;

    if (action === "test_connection") {
      const result = await stripeConnector.testConnection();
      return NextResponse.json({
        success: result.success,
        message: result.message,
        result,
        data: result,
      });
    }

    if (action === "process_refund") {
      const result = await stripeConnector.processRefund({
        chargeId: payload.chargeId,
        paymentIntentId: payload.paymentIntentId,
        amount: Number.parseFloat(payload.amount),
        reason: payload.reason,
        ticketId: payload.ticketId,
        tenantSlug: ctx.tenantSlug,
      });

      return NextResponse.json({
        success: result.success,
        message: result.message,
        ...(result.success ? {} : { error: result.message }),
        result,
        data: result,
      });
    }

    return NextResponse.json(
      { success: false, error: `Unsupported action: ${action}` },
      { status: 400 }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Stripe connector request failed" },
      { status: 500 }
    );
  }
}
