/**
 * Client for Runtime's staff-question verify (servicev8-agentic-runtime src/app/internal/staff-questions/verify/route.ts and
 * src/lib/staff-questions/proof.ts). Agent Messaging proves only which app sent a question; this asks Runtime who asked it.
 * A positive answer proves who asked and grants nothing: Support still applies the asker's current membership and its own
 * permissions. Ported from TaskV8 (servicev8-tasks src/integrations/runtime-staff-question.ts) with Support's names.
 *
 * Nothing here logs; results carry reason codes only, never a token, subject, account, message id or question text.
 */
import { timingSafeEqual } from 'node:crypto';
import { clientCredentialsToken } from '@/lib/voice-calls/consumer';

/** The one scope Runtime accepts on this endpoint, requested explicitly (it is optional on the Keycloak client). */
export const STAFF_QUESTION_SCOPE = 'runtime:staff-question:verify';
export const STAFF_QUESTION_TIMEOUT_MS = 10_000;
export const SOPHIA_HANDLE = 'sophia';

// Runtime's own request and response formats (src/lib/staff-questions/proof.ts).
const TENANT_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,191}$/;
const MESSAGE_ID = /^msg_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HANDLE = /^[a-z][a-z0-9_-]{0,31}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const EMPLOYEE_ADDRESS = /^agent:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\/([a-z][a-z0-9_-]{0,31})$/;

export interface StaffQuestionConfig { verifyUrl: string; tokenUrl: string; clientId: string; clientSecret: string }

export interface StaffQuestionProof {
  tenantId: string;
  accountId: string;
  /** The asking member's identity subject. */
  subject: string;
  /** agent:<installation>/<handle>, the address the question was sent to. */
  employeeAddress: string;
  handle: string;
  /** SHA-256 lowercase hex of the exact body.text Runtime sent. */
  questionDigest: string;
  /** Milliseconds since the epoch; the proof is usable only before it. */
  expiresAt: number;
}

export type StaffQuestionVerification =
  | { status: 'verified'; proof: StaffQuestionProof }
  /** Terminal: Runtime refuses this question (unknown, another app's, closed, past its deadline). */
  | { status: 'rejected'; reason: 'proof_denied' | 'bad_request' | 'invalid_request' }
  /** Retryable until the job's own deadline. */
  | { status: 'unavailable'; reason: 'token_unavailable' | 'unauthorized' | 'server_error' | 'unexpected_status' | 'network' | 'timeout' | 'malformed_response' };

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && v === v.trim();
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The proof in a 200 body, or undefined when any field is missing, mistyped or malformed. */
export function parseStaffQuestionResponse(body: unknown): StaffQuestionProof | undefined {
  if (!isRecord(body) || body.ok !== true || !isRecord(body.question)) return undefined;
  const q = body.question;
  if (!text(q.tenantId, 192) || !TENANT_ID.test(q.tenantId)) return undefined;
  if (!text(q.accountId, 256) || !text(q.subject, 256)) return undefined;
  if (typeof q.handle !== 'string' || !HANDLE.test(q.handle)) return undefined;
  if (typeof q.employeeAddress !== 'string') return undefined;
  const address = EMPLOYEE_ADDRESS.exec(q.employeeAddress);
  if (!address || address[1] !== q.handle) return undefined;
  if (typeof q.questionDigest !== 'string' || !DIGEST.test(q.questionDigest)) return undefined;
  if (typeof q.expiresAt !== 'number' || !Number.isSafeInteger(q.expiresAt) || q.expiresAt <= 0) return undefined;
  return { tenantId: q.tenantId, accountId: q.accountId, subject: q.subject, employeeAddress: q.employeeAddress,
    handle: q.handle, questionDigest: q.questionDigest, expiresAt: q.expiresAt };
}

/** One verifier per configuration: its token is requested with the verify scope and reused until near expiry. */
export function createStaffQuestionVerifier(deps: { config: StaffQuestionConfig; token?: () => Promise<string>; fetcher?: typeof fetch }):
  (input: { tenantId: string; messageId: string }) => Promise<StaffQuestionVerification> {
  const { config } = deps;
  const fetcher = deps.fetcher ?? fetch;
  const token = deps.token ?? clientCredentialsToken({ tokenUrl: config.tokenUrl, clientId: config.clientId, clientSecret: config.clientSecret,
    scope: STAFF_QUESTION_SCOPE, fetcher });
  return async ({ tenantId, messageId }) => {
    if (typeof tenantId !== 'string' || !TENANT_ID.test(tenantId) || typeof messageId !== 'string' || !MESSAGE_ID.test(messageId)) {
      return { status: 'rejected', reason: 'invalid_request' };
    }
    let bearer: string;
    try { bearer = await token(); } catch { return { status: 'unavailable', reason: 'token_unavailable' }; }
    let res: Response;
    try {
      res = await fetcher(config.verifyUrl, {
        method: 'POST',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ tenantId, messageId }),
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(STAFF_QUESTION_TIMEOUT_MS),
      });
    } catch (e) {
      const name = (e as { name?: unknown } | null)?.name;
      return { status: 'unavailable', reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' };
    }
    if (res.status === 403) return { status: 'rejected', reason: 'proof_denied' };
    // Runtime answers 400 only to a request it can never accept: retrying cannot help.
    if (res.status === 400) return { status: 'rejected', reason: 'bad_request' };
    if (res.status === 401) return { status: 'unavailable', reason: 'unauthorized' };
    if (res.status >= 500) return { status: 'unavailable', reason: 'server_error' };
    if (res.status !== 200) return { status: 'unavailable', reason: 'unexpected_status' };
    let body: unknown;
    try { body = await res.json(); } catch { return { status: 'unavailable', reason: 'malformed_response' }; }
    const proof = parseStaffQuestionResponse(body);
    return proof ? { status: 'verified', proof } : { status: 'unavailable', reason: 'malformed_response' };
  };
}

export type StaffQuestionProofFailure = 'tenant_mismatch' | 'wrong_handle' | 'address_mismatch' | 'digest_mismatch' | 'expired';

function same(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'), y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Whether a verified proof is about this answer job: same tenant, addressed to Sophia at the address the job was received
 * on, over the same text, and not yet expired. Every check must pass.
 */
export function checkStaffQuestionProof(
  job: { tenant_id: string; recipient_address: string; question_digest: string },
  proof: StaffQuestionProof,
  now: number = Date.now(),
): { ok: true } | { ok: false; reason: StaffQuestionProofFailure } {
  if (proof.tenantId !== job.tenant_id) return { ok: false, reason: 'tenant_mismatch' };
  if (proof.handle !== SOPHIA_HANDLE) return { ok: false, reason: 'wrong_handle' };
  if (proof.employeeAddress !== job.recipient_address) return { ok: false, reason: 'address_mismatch' };
  if (!same(proof.questionDigest, job.question_digest)) return { ok: false, reason: 'digest_mismatch' };
  if (!Number.isFinite(proof.expiresAt) || proof.expiresAt <= now) return { ok: false, reason: 'expired' };
  return { ok: true };
}
