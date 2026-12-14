import { NextRequest, NextResponse } from "next/server";
import { knowledgev8Connector } from "@/lib/connectors/knowledgev8-connector";
import { db } from "@/lib/db/mock-data";
import { sessionContext } from "@/lib/api/session-tenant";

// Signed-in workspace only: the KnowledgeV8 workspace is the session's own, never one named in the body.
export async function GET(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  const status = knowledgev8Connector.getStatus();
  return NextResponse.json({
    success: true,
    data: status,
  });
}

export async function POST(req: NextRequest) {
  const ctx = await sessionContext(req);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const body = await req.json();
    const { action = "sync", gapId } = body;
    const workspaceId = ctx.tenantSlug;

    if (action === "sync") {
      const result = await knowledgev8Connector.syncWorkspaceConcepts(workspaceId);
      return NextResponse.json({
        success: true,
        message: `Successfully synchronized ${result.syncedCount} curated concepts from KnowledgeV8 workspace '${workspaceId}'!`,
        data: result,
      });
    }

    if (action === "submit_gap") {
      const gap = db.gaps.find((g) => g.id === gapId);
      if (!gap) {
        return NextResponse.json({ success: false, error: "Knowledge gap not found" }, { status: 404 });
      }

      const result = await knowledgev8Connector.submitKnowledgeGapProposal(gap, workspaceId);
      return NextResponse.json({
        success: true,
        message: `Knowledge gap '${gap.topic}' submitted to KnowledgeV8 workspace '${result.targetWorkspace}' as Proposal ${result.proposalId}!`,
        data: result,
      });
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Sync failed" },
      { status: 500 }
    );
  }
}
