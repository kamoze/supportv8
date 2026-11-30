import { NextRequest, NextResponse } from "next/server";
import { qaSynthesizer } from "@/lib/services/qa-scorecard-service";
import { sessionTenant } from "@/lib/api/session-tenant";

export async function GET(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  return NextResponse.json({
    success: true,
    data: qaSynthesizer.getQaMetrics(tenant),
  });
}

// No QA evaluator is connected, so an audit cannot produce real scores.
export async function POST(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  return NextResponse.json(
    { success: false, error: "QA auditing is not available: no evaluator is connected for this workspace." },
    { status: 501 }
  );
}
