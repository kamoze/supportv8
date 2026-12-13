/**
 * The shared AgenticOS chat's turns (migration 020, supportv8.agenticos_chat_turns): private to one member of one native
 * Support workspace, under forced row-level security. Every statement runs in pgClient.withTenantSession, which sets
 * app.current_tenant_id for the transaction; the member's subject is also in every WHERE clause.
 */
import { randomUUID } from "node:crypto";
import { pgClient, type DatabaseSession } from "@/lib/db/pg-client";

export type TurnState = "sent" | "answered" | "not_answered";
export type NotAnsweredReason = "no_access" | "not_hired" | "timed_out" | "could_not_answer";

export interface StoredTurn {
  id: string;
  clientTurnId: string;
  recipient: string;
  text: string;
  state: TurnState;
  reason: NotAnsweredReason | null;
  answer: string | null;
  answeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatScope {
  /** The native Support workspace (tenant_…), as the Runtime session names it. */
  tenantId: string;
  /** The member's identity subject from the Runtime session. */
  subject: string;
}

export type BeginOutcome = { outcome: "started" | "existing"; turn: StoredTurn } | { outcome: "conflict" };

export interface ChatTurnStore {
  turnCounts(scope: ChatScope, since: string): Promise<{ open: number; memberRecent: number; tenantRecent: number }>;
  beginTurn(scope: ChatScope, input: { clientTurnId: string; recipient: string; text: string }): Promise<BeginOutcome>;
  finishTurn(scope: ChatScope, id: string, result: { answer: string } | { reason: NotAnsweredReason }): Promise<void>;
  /** Closes this member's turns left "sent" since before `before` (the process stopped mid-answer). */
  closeStaleTurns(scope: ChatScope, before: string): Promise<void>;
  /** Newest first; `before` is a turn id of this member's. Null when `before` is not theirs. */
  historyPage(scope: ChatScope, before: string | null, limit: number): Promise<{ turns: StoredTurn[]; more: boolean } | null>;
  changedSince(scope: ChatScope, since: string): Promise<StoredTurn[]>;
}

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
const COLUMNS = "id, client_turn_id, recipient, question_text, state, reason, answer_text, answered_at, created_at, updated_at";

function row(r: Record<string, unknown>): StoredTurn {
  return {
    id: String(r.id), clientTurnId: String(r.client_turn_id), recipient: String(r.recipient), text: String(r.question_text),
    state: r.state as TurnState, reason: (r.reason ?? null) as NotAnsweredReason | null,
    answer: (r.answer_text ?? null) as string | null, answeredAt: r.answered_at ? iso(r.answered_at) : null,
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  };
}

export class PostgresChatTurnStore implements ChatTurnStore {
  constructor(private readonly run: <T>(tenantId: string, fn: (s: DatabaseSession) => Promise<T>) => Promise<T>
    = (tenantId, fn) => pgClient.withTenantSession(tenantId, fn)) {}

  async turnCounts(scope: ChatScope, since: string) {
    return this.run(scope.tenantId, async (s) => {
      const [r] = await s.query<{ open: string; member_recent: string; tenant_recent: string }>(
        `SELECT
           count(*) FILTER (WHERE member_subject = $2 AND state = 'sent') AS open,
           count(*) FILTER (WHERE member_subject = $2 AND created_at >= $3) AS member_recent,
           count(*) FILTER (WHERE created_at >= $3) AS tenant_recent
         FROM supportv8.agenticos_chat_turns WHERE tenant_id = $1`,
        [scope.tenantId, scope.subject, since]);
      return { open: Number(r?.open ?? 0), memberRecent: Number(r?.member_recent ?? 0), tenantRecent: Number(r?.tenant_recent ?? 0) };
    });
  }

  async beginTurn(scope: ChatScope, input: { clientTurnId: string; recipient: string; text: string }): Promise<BeginOutcome> {
    return this.run(scope.tenantId, async (s) => {
      const inserted = await s.query(
        `INSERT INTO supportv8.agenticos_chat_turns (id, tenant_id, member_subject, client_turn_id, recipient, question_text)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, member_subject, client_turn_id) DO NOTHING
         RETURNING ${COLUMNS}`,
        [randomUUID(), scope.tenantId, scope.subject, input.clientTurnId, input.recipient, input.text]);
      if (inserted[0]) return { outcome: "started", turn: row(inserted[0]) };
      const [existing] = await s.query(
        `SELECT ${COLUMNS} FROM supportv8.agenticos_chat_turns WHERE tenant_id = $1 AND member_subject = $2 AND client_turn_id = $3`,
        [scope.tenantId, scope.subject, input.clientTurnId]);
      if (!existing) return { outcome: "conflict" };
      const turn = row(existing);
      // A retried POST is the same question to the same employee, or it is a different turn reusing the id.
      return turn.text === input.text && turn.recipient === input.recipient ? { outcome: "existing", turn } : { outcome: "conflict" };
    });
  }

  async finishTurn(scope: ChatScope, id: string, result: { answer: string } | { reason: NotAnsweredReason }) {
    await this.run(scope.tenantId, (s) => "answer" in result
      ? s.query(
        `UPDATE supportv8.agenticos_chat_turns SET state = 'answered', answer_text = $4, reason = NULL, answered_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND member_subject = $2 AND id = $3 AND state = 'sent'`,
        [scope.tenantId, scope.subject, id, result.answer])
      : s.query(
        `UPDATE supportv8.agenticos_chat_turns SET state = 'not_answered', reason = $4, updated_at = now()
         WHERE tenant_id = $1 AND member_subject = $2 AND id = $3 AND state = 'sent'`,
        [scope.tenantId, scope.subject, id, result.reason]));
  }

  async closeStaleTurns(scope: ChatScope, before: string) {
    await this.run(scope.tenantId, (s) => s.query(
      `UPDATE supportv8.agenticos_chat_turns SET state = 'not_answered', reason = 'timed_out', updated_at = now()
       WHERE tenant_id = $1 AND member_subject = $2 AND state = 'sent' AND created_at < $3`,
      [scope.tenantId, scope.subject, before]));
  }

  async historyPage(scope: ChatScope, before: string | null, limit: number) {
    return this.run(scope.tenantId, async (s) => {
      let cursor: { created_at: unknown; id: string } | undefined;
      if (before) {
        [cursor] = await s.query<{ created_at: unknown; id: string }>(
          `SELECT created_at, id FROM supportv8.agenticos_chat_turns WHERE tenant_id = $1 AND member_subject = $2 AND id = $3`,
          [scope.tenantId, scope.subject, before]);
        if (!cursor) return null;
      }
      const rows = cursor
        ? await s.query(
          `SELECT ${COLUMNS} FROM supportv8.agenticos_chat_turns
           WHERE tenant_id = $1 AND member_subject = $2 AND (created_at, id) < ($3::timestamptz, $4::uuid)
           ORDER BY created_at DESC, id DESC LIMIT $5`,
          [scope.tenantId, scope.subject, cursor.created_at, cursor.id, limit + 1])
        : await s.query(
          `SELECT ${COLUMNS} FROM supportv8.agenticos_chat_turns WHERE tenant_id = $1 AND member_subject = $2
           ORDER BY created_at DESC, id DESC LIMIT $3`,
          [scope.tenantId, scope.subject, limit + 1]);
      return { turns: rows.slice(0, limit).map(row), more: rows.length > limit };
    });
  }

  async changedSince(scope: ChatScope, since: string) {
    return this.run(scope.tenantId, async (s) => (await s.query(
      `SELECT ${COLUMNS} FROM supportv8.agenticos_chat_turns WHERE tenant_id = $1 AND member_subject = $2 AND updated_at >= $3
       ORDER BY created_at DESC, id DESC LIMIT 50`,
      [scope.tenantId, scope.subject, since])).map(row));
  }
}
