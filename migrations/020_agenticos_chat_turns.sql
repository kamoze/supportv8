-- Migration 020: the shared AgenticOS chat's turns (owner platform rule 4; docsv8 standards/agenticos-chat-embed-v1.md,
-- section 4). One row per question a member asked one of Support's employees in Support's own chat, private to that
-- member, under forced row-level security on the native workspace (app.current_tenant_id, as every Support table).
-- Questions and answers are stored only here; logs never carry them. Nothing else reads this table.
CREATE TABLE IF NOT EXISTS supportv8.agenticos_chat_turns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       text NOT NULL,
  member_subject  text NOT NULL CHECK (char_length(member_subject) BETWEEN 1 AND 255),
  client_turn_id  text NOT NULL CHECK (client_turn_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  recipient       text NOT NULL CHECK (recipient ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  question_text   text NOT NULL CHECK (char_length(question_text) BETWEEN 1 AND 4000),
  state           text NOT NULL DEFAULT 'sent' CHECK (state IN ('sent', 'answered', 'not_answered')),
  reason          text CHECK (reason IS NULL OR reason IN ('no_access', 'not_hired', 'timed_out', 'could_not_answer')),
  answer_text     text CHECK (answer_text IS NULL OR char_length(answer_text) BETWEEN 1 AND 4000),
  answered_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, member_subject, client_turn_id),
  CONSTRAINT agenticos_chat_turns_answer_check CHECK ((state = 'answered') = (answer_text IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS agenticos_chat_turns_member_idx
  ON supportv8.agenticos_chat_turns (tenant_id, member_subject, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS agenticos_chat_turns_changed_idx
  ON supportv8.agenticos_chat_turns (tenant_id, member_subject, updated_at);

ALTER TABLE supportv8.agenticos_chat_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE supportv8.agenticos_chat_turns FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agenticos_chat_turns_tenant_isolation ON supportv8.agenticos_chat_turns;
CREATE POLICY agenticos_chat_turns_tenant_isolation ON supportv8.agenticos_chat_turns FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), ''));

DO $$ BEGIN IF to_regrole('supportv8_app') IS NOT NULL THEN
  GRANT SELECT, INSERT, UPDATE ON supportv8.agenticos_chat_turns TO supportv8_app;
END IF; END $$;
