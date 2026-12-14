/**
 * Wiring for the /agenticos-chat/v1 route: the verified Runtime session becomes the chat's actor, and the default
 * dependencies are Support's own Registry reader, Sophia's Forge hire and Support's own data for her context.
 */
import { buildSupportIntelligenceContext } from "@/lib/chat/support-intelligence-context";
import { authorizeRuntimeSupportRequest } from "@/lib/service-app/runtime-session";
import { readSupportWorkforce } from "@/lib/workforce/registry-workforce";
import { defaultSophiaHireDeps, findActiveSophiaHire } from "@/lib/workforce/sophia-hire";
import type { ChatActor, ChatDependencies } from "./handler";
import { PostgresChatTurnStore } from "./store";

export async function chatActor(request: Request): Promise<ChatActor | null> {
  const auth = await authorizeRuntimeSupportRequest(request);
  if (!auth) return null;
  const { session, access } = auth;
  return {
    accountId: session.accountId,
    registryTenantId: session.tenantId,
    workspaceId: session.workspaceId,
    tenantDomain: session.tenantDomain,
    subject: session.sub,
    // Presentation only (owners see the set-up and billing buttons); nothing is authorized by it.
    owner: access.workspaceRole === "owner",
    runtimeUrl: session.runtimeUrl ?? null,
  };
}

let shared: ChatDependencies | null = null;

export function defaultChatDependencies(): ChatDependencies {
  if (shared) return shared;
  const hireDeps = defaultSophiaHireDeps();
  shared = {
    store: new PostgresChatTurnStore(),
    workforce: (scope) => readSupportWorkforce(scope),
    hire: hireDeps ? (scope) => findActiveSophiaHire(scope, hireDeps) : null,
    forge: hireDeps?.forge ?? null,
    context: buildSupportIntelligenceContext,
  };
  return shared;
}
