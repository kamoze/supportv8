import { NextRequest, NextResponse } from "next/server";
import { vocDigest } from "@/lib/services/voc-digest-service";
import { sessionTenant } from "@/lib/api/session-tenant";

export async function GET(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  return NextResponse.json({
    success: true,
    data: {
      voc: vocDigest.getVocOverview(tenant),
      digest: vocDigest.generateShiftDigest(tenant),
    },
  });
}

export async function POST(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  try {
    const body = await req.json().catch(() => ({}));
    const { action = "regenerate" } = body;

    // No Slack or email delivery is wired here, so a broadcast cannot be reported as sent.
    if (action === "broadcast") {
      return NextResponse.json(
        { success: false, error: "Broadcast is not available: no delivery channel is connected." },
        { status: 501 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Shift handoff briefing successfully generated.",
      data: vocDigest.generateShiftDigest(tenant),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "VoC digest failed" },
      { status: 500 }
    );
  }
}
