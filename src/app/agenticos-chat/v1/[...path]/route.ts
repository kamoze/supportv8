// The shared AgenticOS chat's host backend (src/lib/agenticos-chat/handler.ts). Only a verified Runtime session reaches it.
import { chatWriteAllowed } from "@/lib/agenticos-chat/csrf";
import { handleChatRequest } from "@/lib/agenticos-chat/handler";
import { chatActor, defaultChatDependencies } from "@/lib/agenticos-chat/route-support";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 16_384;

async function handle(request: Request): Promise<Response> {
  const actor = await chatActor(request);
  if (!actor) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
  let body: Record<string, unknown> | null = null;
  const writeAllowed = request.method === "POST" && chatWriteAllowed(request);
  if (request.method === "POST" && writeAllowed) {
    const raw = await request.text();
    if (raw.length <= MAX_BODY_BYTES) {
      try {
        const parsed: unknown = JSON.parse(raw);
        body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
      } catch {
        body = null;
      }
    }
  }
  return handleChatRequest(request, actor, writeAllowed, body, defaultChatDependencies());
}

export const GET = handle;
export const POST = handle;
