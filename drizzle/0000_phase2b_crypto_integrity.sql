-- ProofFlow Phase 2B Migration: Cryptographic Trust & Database Integrity
-- Non-destructive migration preserving all existing rows.
-- Existing execution_events default to hash_version = 'pf-ev-v1' so historical digests remain verifiable.

ALTER TABLE "executions"
  ADD COLUMN IF NOT EXISTS "commitment_version" text,
  ADD COLUMN IF NOT EXISTS "merkle_root" text,
  ADD COLUMN IF NOT EXISTS "final_event_hash" text,
  ADD COLUMN IF NOT EXISTS "commitment_signature" text,
  ADD COLUMN IF NOT EXISTS "signing_key_id" text,
  ADD COLUMN IF NOT EXISTS "committed_at" timestamp,
  ADD COLUMN IF NOT EXISTS "finalized_at" timestamp;

CREATE INDEX IF NOT EXISTS "executions_signing_key_idx" ON "executions" ("signing_key_id");
CREATE INDEX IF NOT EXISTS "executions_finalized_idx" ON "executions" ("finalized_at");

ALTER TABLE "execution_events"
  ADD COLUMN IF NOT EXISTS "hash_version" text NOT NULL DEFAULT 'pf-ev-v1';

DROP INDEX IF EXISTS "exec_events_seq_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "exec_events_seq_unique_idx"
  ON "execution_events" ("execution_id", "sequence_index");

DROP INDEX IF EXISTS "api_keys_hash_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "api_keys_hash_unique_idx"
  ON "api_keys" ("key_hash");

CREATE INDEX IF NOT EXISTS "tool_inv_event_idx" ON "tool_invocations" ("event_id");
CREATE INDEX IF NOT EXISTS "anomalies_execution_idx" ON "anomalies" ("execution_id");
CREATE INDEX IF NOT EXISTS "anomalies_event_idx" ON "anomalies" ("event_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tool_invocations_event_id_execution_events_event_id_fk'
  ) THEN
    ALTER TABLE "tool_invocations"
      ADD CONSTRAINT "tool_invocations_event_id_execution_events_event_id_fk"
      FOREIGN KEY ("event_id") REFERENCES "public"."execution_events"("event_id")
      ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'anomalies_event_id_execution_events_event_id_fk'
  ) THEN
    ALTER TABLE "anomalies"
      ADD CONSTRAINT "anomalies_event_id_execution_events_event_id_fk"
      FOREIGN KEY ("event_id") REFERENCES "public"."execution_events"("event_id")
      ON DELETE set null ON UPDATE no action;
  END IF;
END $$;
