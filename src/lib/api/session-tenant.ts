import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { RequestAuthError, resolveRequestTenant, type RequestTenantContext } from "@/lib/auth/request-tenant";

// The workspace comes from the signed-in session, never from a query parameter,
// a header the caller chooses, or a default.
export async function sessionContext(req: NextRequest | Request): Promise<RequestTenantContext | NextResponse> {
  try {
    return await resolveRequestTenant(req, { requireAuthentication: true });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    throw error;
  }
}

/** Signed-in workspace slug, or the 401/403 response to return. */
export async function sessionTenant(req: NextRequest | Request): Promise<string | NextResponse> {
  const ctx = await sessionContext(req);
  return ctx instanceof NextResponse ? ctx : ctx.tenantSlug;
}
