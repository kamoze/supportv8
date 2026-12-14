import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Unsigned hand-off links are no longer accepted (anyone could craft one to bind a workspace to an account or set
// its credits). Users arrive from Runtime through its verified session; this address just returns them home.
export async function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/", request.url));
}

export async function POST() {
  return NextResponse.json(
    { success: false, error: "Unsigned hand-offs are not accepted. Open Support from Runtime." },
    { status: 403 },
  );
}
