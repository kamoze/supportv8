// The chat's CSRF token for this member's own Runtime session (src/lib/agenticos-chat/csrf.ts). Same origin, no store.
import { chatCsrfToken } from "@/lib/agenticos-chat/csrf";
import { chatActor } from "@/lib/agenticos-chat/route-support";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const actor = await chatActor(request);
  const token = actor ? chatCsrfToken(request) : null;
  return new Response(JSON.stringify(token ? { csrfToken: token } : { error: "unauthorized" }), {
    status: token ? 200 : 401,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
