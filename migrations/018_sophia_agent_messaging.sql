-- Migration 018: Sophia answers Agent Messaging (docsv8 docs/architecture/2026-12-09-voice-call-paths-and-call-separation.md,
-- sections 6 and 10: "Before Registry's switch is turned on, Support must answer Agent Messaging for `sophia`"; cutover R7d,
-- wave 3c). Modelled on TaskV8's Dexter answer jobs (servicev8-tasks migrations 0044 and 0045, docs/agent-messaging.md 4-5).
-- Nothing reads or writes this table unless SUPPORT_SOPHIA_MESSAGING_ENABLED is exactly 'true'.
--
-- One row per question Runtime chat in the same tenant sent to agent:<support installation>/sophia, once per
-- (tenant, message id). tenant_id is the Registry (Agent Messaging) tenant, as in the Work Delegation client tables of 017.
-- question_digest is the SHA-256 hex of the exact body.text received; it is what Runtime's staff-question proof is checked
-- against. question_text is kept only while the job needs it to answer: it is cleared when the reply is stored and when the
-- job ends, so a finished job keeps the digest, never the text. answer_text is the reply exactly as sent (or to be resent).
CREATE TABLE IF NOT EXISTS supportv8.sophia_answer_jobs (
  tenant_id         text NOT NULL,
  message_id        text NOT NULL,
  handle            text NOT NULL CHECK (handle = 'sophia'),
  sender_address    text NOT NULL,
  recipient_address text NOT NULL,
  question_text     text CHECK (question_text IS NULL OR char_length(question_text) BETWEEN 1 AND 4000),
  question_digest   text NOT NULL CHECK (question_digest ~ '^[0-9a-f]{64}$'),
  state             text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'working', 'answered', 'refused', 'expired', 'failed')),
  attempts          integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_until       timestamptz,
  next_attempt_at   timestamptz,
  deadline_at       timestamptz NOT NULL,
  reason            text,
  answer_text       text,
  reply_state       text CHECK (reply_state IS NULL OR reply_state IN ('answered', 'refused', 'failed')),
  proof_expires_at  timestamptz,
  received_at       timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, message_id),
  CONSTRAINT sophia_answer_jobs_reply_pair_check CHECK ((answer_text IS NULL) = (reply_state IS NULL))
);
CREATE INDEX IF NOT EXISTS sophia_answer_jobs_state_idx ON supportv8.sophia_answer_jobs (tenant_id, state, deadline_at);

ALTER TABLE supportv8.sophia_answer_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE supportv8.sophia_answer_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sophia_answer_jobs_tenant_isolation ON supportv8.sophia_answer_jobs;
CREATE POLICY sophia_answer_jobs_tenant_isolation ON supportv8.sophia_answer_jobs FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.current_registry_tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_registry_tenant_id', true), ''));

DO $$ BEGIN IF to_regrole('supportv8_app') IS NOT NULL THEN
  GRANT SELECT, INSERT, UPDATE ON supportv8.sophia_answer_jobs TO supportv8_app;
END IF; END $$;
