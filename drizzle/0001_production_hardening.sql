-- ProofFlow Production Hardening Migration (Additive / Non-Destructive)
-- Preserves all existing users, api_keys, workflows, executions, and pf-ev-v1/pf-ev-v2 events.

-- 1. Multi-tenant organization identifier (server-managed; never user-editable)
ALTER TABLE users ADD COLUMN IF NOT EXISTS org_id text;
ALTER TABLE workflows ADD COLUMN IF NOT EXISTS org_id text;
ALTER TABLE executions ADD COLUMN IF NOT EXISTS owner_id integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE executions ADD COLUMN IF NOT EXISTS org_id text;

CREATE INDEX IF NOT EXISTS workflows_owner_idx ON workflows (owner_id);
CREATE INDEX IF NOT EXISTS workflows_org_idx ON workflows (org_id);
CREATE INDEX IF NOT EXISTS executions_owner_idx ON executions (owner_id);
CREATE INDEX IF NOT EXISTS executions_org_idx ON executions (org_id);

-- Backfill execution owner_id / org_id from parent workflow when unset
UPDATE executions e
SET owner_id = w.owner_id,
    org_id = w.org_id
FROM workflows w
WHERE e.workflow_id = w.id
  AND e.owner_id IS NULL
  AND w.owner_id IS NOT NULL;

-- 2. API key lifecycle (expiration, revocation, rotation)
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS expires_at timestamp;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS revoked_at timestamp;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS rotated_from_key_id text;
CREATE INDEX IF NOT EXISTS api_keys_expires_idx ON api_keys (expires_at);

-- 3. Event ingestion idempotency (PostgreSQL treats multiple NULLs as distinct)
ALTER TABLE execution_events ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS exec_events_idempotency_unique_idx
  ON execution_events (execution_id, idempotency_key);

-- 4. Dedicated security audit log table (isolated from execution_events hash chains)
CREATE TABLE IF NOT EXISTS security_audit_logs (
  id serial PRIMARY KEY,
  audit_id text NOT NULL UNIQUE,
  request_id text,
  action text NOT NULL,
  severity text NOT NULL DEFAULT 'info',
  outcome text NOT NULL,
  actor_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  actor_key_id text,
  actor_role text,
  actor_label text,
  org_id text,
  resource_type text,
  resource_id text,
  ip_address text,
  user_agent text,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sec_audit_action_idx ON security_audit_logs (action);
CREATE INDEX IF NOT EXISTS sec_audit_severity_idx ON security_audit_logs (severity);
CREATE INDEX IF NOT EXISTS sec_audit_actor_idx ON security_audit_logs (actor_user_id);
CREATE INDEX IF NOT EXISTS sec_audit_resource_idx ON security_audit_logs (resource_id);
CREATE INDEX IF NOT EXISTS sec_audit_created_idx ON security_audit_logs (created_at);

-- ROLLBACK STRATEGY (run manually only if reverting this migration):
-- DROP TABLE IF EXISTS security_audit_logs;
-- DROP INDEX IF EXISTS exec_events_idempotency_unique_idx;
-- ALTER TABLE execution_events DROP COLUMN IF EXISTS idempotency_key;
-- DROP INDEX IF EXISTS api_keys_expires_idx;
-- ALTER TABLE api_keys DROP COLUMN IF EXISTS rotated_from_key_id;
-- ALTER TABLE api_keys DROP COLUMN IF EXISTS revoked_at;
-- ALTER TABLE api_keys DROP COLUMN IF EXISTS expires_at;
-- DROP INDEX IF EXISTS executions_org_idx;
-- DROP INDEX IF EXISTS executions_owner_idx;
-- ALTER TABLE executions DROP COLUMN IF EXISTS org_id;
-- ALTER TABLE executions DROP COLUMN IF EXISTS owner_id;
-- DROP INDEX IF EXISTS workflows_org_idx;
-- DROP INDEX IF EXISTS workflows_owner_idx;
-- ALTER TABLE workflows DROP COLUMN IF EXISTS org_id;
-- ALTER TABLE users DROP COLUMN IF EXISTS org_id;
