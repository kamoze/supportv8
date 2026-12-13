/**
 * Sophia answers Agent Messaging (docsv8 docs/architecture/2026-12-09-voice-call-paths-and-call-separation.md sections 6 and
 * 10; cutover R7d, wave 3c). Questions people ask Sophia from Runtime chat arrive at agent:<support installation>/sophia;
 * Support verifies who asked with Runtime, applies that member's current Registry membership and Support access, checks
 * Sophia is hired, and answers from the same bounded Support intelligence the in-app chat gives her. Modelled on TaskV8's
 * Dexter (servicev8-tasks docs/agent-messaging.md items 4 and 5).
 *
 * Off unless SUPPORT_SOPHIA_MESSAGING_ENABLED is exactly "true". Off, the worker does not even load this module. On, it needs:
 *   SUPPORT_AGENT_MESSAGING_URL, SUPPORT_AGENT_MESSAGING_TOKEN_URL,
 *   SUPPORT_AGENT_MESSAGING_CLIENT_ID / _SECRET          supportv8-agent-messaging (audience agent-messaging), requesting
 *                                                         scope agent-messaging:call
 *   SUPPORT_STAFF_QUESTION_VERIFY_URL                    Runtime POST /internal/staff-questions/verify
 *   SUPPORT_STAFF_QUESTION_TOKEN_URL,
 *   SUPPORT_STAFF_QUESTION_CLIENT_ID / _SECRET           supportv8-staff-question (audience servicev8-agentic-runtime),
 *                                                         requesting scope runtime:staff-question:verify
 * and the settings the web app already uses for the same checks:
 *   DATABASE_URL                                          the answer jobs (migration 018) and the workspace reads
 *   REGISTRY_URL, SERVICEV8_OIDC_ISSUER,
 *   SUPPORTV8_RUNTIME_REGISTRY_CLIENT_ID / _SECRET        current membership and installations (runtime-access.ts)
 *   FORGE_GATEWAY_URL and its model token                 the metered model call (forge-gateway.ts)
 * Optional: SUPPORT_WORK_DELEGATION_URL, _TOKEN_URL, _CLIENT_ID, _SECRET seed which tenants Support is installed in before
 * their first signal. Anything required missing: nothing starts and one reason code is logged.
 */
import postgres from 'postgres';
import { listServiceInstallations } from '@/lib/work-delegation/client';
import { clientCredentialsToken } from '@/lib/voice-calls/consumer';
import { createVoiceCallStore } from '@/lib/voice-calls/store';
import { RegistrySupportAuthority, resolveOperationalSupportAccess } from '@/lib/service-app/runtime-access';
import { ForgeGateway, forgeGatewayConfigFromEnv } from '@/lib/agentic-runtime/gateway/forge-gateway';
import { extractNarrative, isBudgetExhausted } from '@/lib/agentic-runtime/gateway/completion';
import { buildSupportIntelligenceContext } from '@/lib/chat/support-intelligence-context';
import { SOPHIA_PRODUCT_ID, SUPPORT_VERTICAL_ID } from '@/lib/voice/support-platform';
import { SophiaAnswerJobs } from './jobs';
import { SophiaInbox } from './inbox';
import { SophiaAnswerRunner, type SophiaAsker, type SophiaRunnerDeps } from './runner';
import { createStaffQuestionVerifier, type StaffQuestionConfig } from './staff-question';

/** Agent Messaging's service scope, requested explicitly (optional on the Keycloak client, required by the service). */
export const AGENT_MESSAGING_SCOPE = 'agent-messaging:call';
/** The in-app chat's model call for Sophia (src/app/api/chat/route.ts). */
export const SOPHIA_MODEL_FEATURE = 'agent_narrative';
export const SOPHIA_MODEL_MAX_TOKENS = 700;

export type Env = Readonly<Record<string, string | undefined>>;
export type SophiaMessagingConfig = {
  agentMessaging: { baseUrl: string; tokenUrl: string; clientId: string; clientSecret: string };
  staffQuestion: StaffQuestionConfig;
  databaseUrl: string;
  workDelegation?: { baseUrl: string; tokenUrl: string; clientId: string; clientSecret: string };
};
export type SophiaMessagingSetting = { enabled: false } | { enabled: true; config: SophiaMessagingConfig } | { enabled: true; reason: string };

export const sophiaMessagingEnabled = (env: Env = process.env) => env.SUPPORT_SOPHIA_MESSAGING_ENABLED === 'true';

export function readSophiaMessagingSetting(env: Env = process.env): SophiaMessagingSetting {
  if (!sophiaMessagingEnabled(env)) return { enabled: false };
  const value = (key: string) => { const v = env[key]?.trim(); return v ? v : undefined; };
  const url = (raw: string | undefined) => {
    if (!raw) return undefined;
    try { const u = new URL(raw); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && !u.hash ? raw : undefined; }
    catch { return undefined; }
  };
  const amUrl = url(value('SUPPORT_AGENT_MESSAGING_URL')), amTokenUrl = url(value('SUPPORT_AGENT_MESSAGING_TOKEN_URL'));
  const amId = value('SUPPORT_AGENT_MESSAGING_CLIENT_ID'), amSecret = value('SUPPORT_AGENT_MESSAGING_CLIENT_SECRET');
  const sqUrl = url(value('SUPPORT_STAFF_QUESTION_VERIFY_URL')), sqTokenUrl = url(value('SUPPORT_STAFF_QUESTION_TOKEN_URL'));
  const sqId = value('SUPPORT_STAFF_QUESTION_CLIENT_ID'), sqSecret = value('SUPPORT_STAFF_QUESTION_CLIENT_SECRET');
  if (!amUrl) return { enabled: true, reason: 'agent_messaging_url_missing' };
  if (!amTokenUrl) return { enabled: true, reason: 'agent_messaging_token_url_missing' };
  if (!amId || !amSecret) return { enabled: true, reason: 'agent_messaging_client_missing' };
  if (!sqUrl) return { enabled: true, reason: 'staff_question_verify_url_missing' };
  if (!sqTokenUrl) return { enabled: true, reason: 'staff_question_token_url_missing' };
  if (!sqId || !sqSecret) return { enabled: true, reason: 'staff_question_client_missing' };
  const databaseUrl = value('DATABASE_URL');
  if (!databaseUrl) return { enabled: true, reason: 'database_missing' };
  if (!url(value('REGISTRY_URL')) || !url(value('SERVICEV8_OIDC_ISSUER')) || !value('SUPPORTV8_RUNTIME_REGISTRY_CLIENT_ID') || !value('SUPPORTV8_RUNTIME_REGISTRY_CLIENT_SECRET')) {
    return { enabled: true, reason: 'registry_missing' };
  }
  if (!forgeGatewayConfigFromEnv(env)) return { enabled: true, reason: 'model_gateway_missing' };
  const wdUrl = url(value('SUPPORT_WORK_DELEGATION_URL')), wdTokenUrl = url(value('SUPPORT_WORK_DELEGATION_TOKEN_URL'));
  const wdId = value('SUPPORT_WORK_DELEGATION_CLIENT_ID'), wdSecret = value('SUPPORT_WORK_DELEGATION_CLIENT_SECRET');
  return { enabled: true, config: {
    agentMessaging: { baseUrl: amUrl, tokenUrl: amTokenUrl, clientId: amId, clientSecret: amSecret },
    staffQuestion: { verifyUrl: sqUrl, tokenUrl: sqTokenUrl, clientId: sqId, clientSecret: sqSecret },
    databaseUrl,
    ...(wdUrl && wdTokenUrl && wdId && wdSecret ? { workDelegation: { baseUrl: wdUrl, tokenUrl: wdTokenUrl, clientId: wdId, clientSecret: wdSecret } } : {}),
  } };
}

type Row = Record<string, unknown>;
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * The verticals a Sophia hire can live in. A hire that arrives with a plan is acquired in Runtime (Registry installation
 * `verticalId` and Forge hire vertical `runtime`, like Vivian's); `supportv8` is a hire made in Support itself. Forge Gateway's
 * supportv8-model token is bound to exactly these two verticals.
 */
export const SOPHIA_HIRE_VERTICALS: readonly string[] = ['runtime', SUPPORT_VERTICAL_ID];

/**
 * Sophia's active hire among an account and tenant's Registry installations: Support's own rule for an active Sophia hire
 * (src/lib/voice/support-platform.ts resolveSophiaLaunch: product servicev8.ai-support-agent, entitlement active, with an
 * installation and a hire id, exactly one) together with the rule Registry uses before it lists her `ready`
 * (servicev8-registry src/registry/delegation-employees.ts: an ai_employee installation, active and unexpired), in one of
 * SOPHIA_HIRE_VERTICALS. Null when none or more than one match.
 */
export function activeSophiaHire(rows: readonly Row[], scope: { accountId: string; tenantId: string }, now = Date.now()):
  { installationId: string; hireId: string; verticalId: string } | null {
  const matches = rows.filter((r) => r.accountId === scope.accountId && r.tenantId === scope.tenantId && r.productId === SOPHIA_PRODUCT_ID
    && r.productKind === 'ai_employee' && typeof r.verticalId === 'string' && SOPHIA_HIRE_VERTICALS.includes(r.verticalId)
    && r.entitlementStatus === 'active' && r.installationState === 'active'
    && (r.expiresAt === undefined || r.expiresAt === null || (typeof r.expiresAt === 'string' && Date.parse(r.expiresAt) > now))
    && nonEmpty(r.installationId) && nonEmpty(r.hireId));
  const m = matches[0];
  return matches.length === 1 && m ? { installationId: m.installationId as string, hireId: m.hireId as string, verticalId: m.verticalId as string } : null;
}

export interface SophiaWiring {
  /** Where the asker's workspace comes from: this installation's own Runtime workspace in the tenant (migration 017). */
  workspace(installationId: string, registryTenantId: string): Promise<{ nativeTenantId: string; accountId: string } | null>;
  /** resolveOperationalSupportAccess: current Registry membership and Support access, or null. */
  access(scope: { accountId: string; tenantId: string; verticalId: 'runtime'; installationId: string; workspaceId: string; subject: string }):
    Promise<{ capability: 'support:read' | 'support:manage'; domain: string } | null>;
  installations(accountId: string, tenantId: string): Promise<Row[]>;
  forge: Pick<ForgeGateway, 'getHire' | 'complete'>;
  context: typeof buildSupportIntelligenceContext;
}

/** The runner's permission, hire, read and model steps over Support's own code paths. */
export function sophiaRunnerSteps(w: SophiaWiring): Pick<SophiaRunnerDeps, 'resolveAsker' | 'findHire' | 'context' | 'complete'> {
  return {
    async resolveAsker({ tenantId, accountId, subject, installationId }) {
      const ws = await w.workspace(installationId, tenantId);
      if (!ws || ws.accountId !== accountId) return null;
      const access = await w.access({ accountId, tenantId, verticalId: 'runtime', installationId, workspaceId: ws.nativeTenantId, subject });
      if (!access || (access.capability !== 'support:read' && access.capability !== 'support:manage') || !nonEmpty(access.domain)) return null;
      const asker: SophiaAsker = { tenantId, accountId, subject, workspaceId: ws.nativeTenantId, domain: access.domain, capability: access.capability };
      return asker;
    },
    async findHire(asker) {
      const hire = activeSophiaHire(await w.installations(asker.accountId, asker.tenantId), asker);
      if (!hire) return null;
      // Forge's own record agrees before any model call: this workspace's hire, active, in the vertical Registry holds it in
      // (runtime for a plan hire). Unreadable is retried, never "not hired".
      const forgeHire = await w.forge.getHire(asker.domain, hire.hireId);
      if (!forgeHire) throw new Error('sophia_hire_unavailable');
      return forgeHire.instanceId === hire.hireId && forgeHire.tenantId === asker.domain && forgeHire.status === 'active'
        && forgeHire.vertical === hire.verticalId ? { instanceId: hire.hireId } : null;
    },
    async context(asker, questionText) {
      const c = await w.context(asker.workspaceId, questionText);
      return { prompt: c.prompt, issues: c.issuesCount, problems: c.problemsCount, trends: c.trendsCount };
    },
    async complete(asker, input) {
      const completion = await w.forge.complete(asker.domain, { instanceId: input.instanceId, feature: SOPHIA_MODEL_FEATURE,
        maxTokens: SOPHIA_MODEL_MAX_TOKENS, messages: input.messages });
      if (!completion) throw new Error('sophia_model_unavailable');
      if (isBudgetExhausted(completion)) return { budgetExhausted: true };
      const answer = extractNarrative(completion).trim();
      return { content: answer === 'Task complete.' ? '' : answer };
    },
  };
}

type Log = (event: string, fields?: Record<string, string | number | boolean>) => void;
const defaultLog: Log = (event, fields = {}) => console.log(JSON.stringify({ event, component: 'sophia-messaging', ...fields }));

/** Starts the inbox and the answer runner when the switch is on and every setting is present; otherwise changes nothing. */
export async function startSophiaMessaging(input: { env?: Env; fetcher?: typeof fetch; log?: Log; wiring?: SophiaWiring } = {}):
  Promise<{ stop(): Promise<void> } | undefined> {
  const env = input.env ?? process.env;
  const log = input.log ?? defaultLog;
  const setting = readSophiaMessagingSetting(env);
  if (!setting.enabled) return undefined;
  if (!('config' in setting)) { log('sophia_messaging.disabled', { reason: setting.reason }); return undefined; }
  const c = setting.config;
  const fetcher = input.fetcher;
  const amToken = clientCredentialsToken({ ...c.agentMessaging, scope: AGENT_MESSAGING_SCOPE, ...(fetcher ? { fetcher } : {}) });
  // PgBouncer in transaction mode: no prepared statements. Every statement sets its own tenant (forced RLS).
  const sql = postgres(c.databaseUrl, { prepare: false, max: 2, idle_timeout: 30 });
  const jobs = new SophiaAnswerJobs(sql);
  const wd = c.workDelegation;
  const wdToken = wd ? clientCredentialsToken({ tokenUrl: wd.tokenUrl, clientId: wd.clientId, clientSecret: wd.clientSecret, ...(fetcher ? { fetcher } : {}) }) : undefined;
  const inbox = new SophiaInbox({
    baseUrl: c.agentMessaging.baseUrl, token: amToken, jobs, log, ...(fetcher ? { fetcher } : {}),
    ...(wd && wdToken ? { installations: () => listServiceInstallations({ baseUrl: wd.baseUrl, token: wdToken, ...(fetcher ? { fetcher } : {}) }) } : {}),
  });
  const authority = new RegistrySupportAuthority({ env, ...(fetcher ? { request: fetcher } : {}) });
  const forgeConfig = forgeGatewayConfigFromEnv(env)!;
  const voiceStore = createVoiceCallStore();
  const wiring: SophiaWiring = input.wiring ?? {
    workspace: (installationId, registryTenantId) => voiceStore.workspace(installationId, registryTenantId),
    access: (scope) => resolveOperationalSupportAccess(scope),
    installations: (accountId, tenantId) => authority.installations(accountId, tenantId),
    forge: new ForgeGateway({ ...forgeConfig, ...(fetcher ? { fetchImpl: fetcher } : {}), onError: (message) => log('sophia.model_gateway', { message: message.slice(0, 80) }) }),
    context: buildSupportIntelligenceContext,
  };
  const runner = new SophiaAnswerRunner({
    jobs, log: (event, fields) => log(event, Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null)) as Record<string, string | number | boolean>),
    verify: createStaffQuestionVerifier({ config: c.staffQuestion, ...(fetcher ? { fetcher } : {}) }),
    send: (msg) => inbox.sendReply(msg),
    ...sophiaRunnerSteps(wiring),
  });
  const listener = inbox.listen({ afterDrain: (tenantId) => runner.kick(tenantId) });
  log('sophia_messaging.started');
  return {
    async stop() {
      await listener.stop();
      await runner.stop();
      await sql.end({ timeout: 5 });
    },
  };
}
