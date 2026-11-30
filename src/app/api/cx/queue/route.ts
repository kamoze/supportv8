import { NextRequest, NextResponse } from "next/server";
import { queueLoadBalancer } from "@/lib/services/queue-load-balancer-service";
import { sessionTenant } from "@/lib/api/session-tenant";

export async function GET(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  return NextResponse.json({
    success: true,
    data: queueLoadBalancer.getQueueMetrics(tenant),
  });
}

export async function POST(req: NextRequest) {
  const tenant = await sessionTenant(req);
  if (typeof tenant !== "string") return tenant;
  const result = queueLoadBalancer.rebalanceQueues(tenant);
  return NextResponse.json(
    result.success
      ? { success: true, message: result.message, data: result.metrics }
      : { success: false, error: result.message, data: result.metrics },
    { status: result.success ? 200 : 409 }
  );
}
