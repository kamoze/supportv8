/**
 * Sophia's hire rule and model call settings, shared by her Agent Messaging answerer (./start.ts, worker only) and the
 * web app (reply drafts and the shared AgenticOS chat). This module imports nothing worker-only.
 */
import { SOPHIA_HIRE_VERTICALS, SOPHIA_PRODUCT_ID } from '@/lib/voice/support-platform';

/** Sophia's model call (Agent Messaging answers, the shared AgenticOS chat). */
export const SOPHIA_MODEL_FEATURE = 'agent_narrative';
export const SOPHIA_MODEL_MAX_TOKENS = 700;

type Row = Record<string, unknown>;
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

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

