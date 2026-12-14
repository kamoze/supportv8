import { NextRequest, NextResponse } from "next/server";
import { verticalHandoff, type HandoffPayload } from "@/lib/verticals/handoff";
import { marketplaceService } from "@/lib/services/marketplace-service";
import { sessionContext } from "@/lib/api/session-tenant";

// Signed-in workspace only. An unsigned hand-off token or payload is never accepted: it would let any caller bind a
// workspace to an account or set its credits. Runtime hands users over through its verified session instead.
const UNSIGNED_REFUSED = { success: false, error: "Unsigned hand-offs are not accepted. Open Support from Runtime." };

export async function POST(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, any>;

    if (body.action === "accept" || (body.token && !body.targetVertical)) {
      return NextResponse.json(UNSIGNED_REFUSED, { status: 403 });
    }

    // An outbound hand-off from this workspace: tenant and account are the session's; plan, credits and bound
    // apps are never taken from the caller.
    const { sourceVertical = "supportv8", targetVertical = "orderv8", customerRef, issueId, problemId, summary, requestedAction } = body;
    const payload: HandoffPayload = {
      sourceVertical,
      targetVertical,
      tenantId: ctx.tenantSlug,
      ...(ctx.accountId ? { accountId: ctx.accountId } : {}),
      customerRef,
      issueId,
      problemId,
      summary: summary || `Customer issue transferred from ${sourceVertical}`,
      requestedAction,
      authUserId: ctx.userId,
      timestamp: new Date().toISOString(),
    };

    const handoff = verticalHandoff.createHandoffToken(payload);
    return NextResponse.json({ success: true, data: handoff, payload: handoff.payload, sharedCredits: handoff.sharedCredits });
  } catch {
    return NextResponse.json({ success: false, error: "Handoff failed" }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  const searchParams = new URL(req.url).searchParams;
  if (searchParams.get("token") || searchParams.get("payload")) {
    return NextResponse.json(UNSIGNED_REFUSED, { status: 403 });
  }
  // Only the session's own account; an account named in the query is ignored.
  if (!ctx.accountId) {
    return NextResponse.json({ success: false, error: "No shared account is linked to this workspace." }, { status: 404 });
  }
  return NextResponse.json({
    success: true,
    data: {
      accountId: ctx.accountId,
      boundApps: marketplaceService.getBoundApps(ctx.accountId),
      sharedCredits: marketplaceService.getCredits(ctx.tenantSlug, ctx),
    },
  });
}
