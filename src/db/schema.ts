import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Developer'),
  role: text('role').notNull().default('developer'), // admin | developer | auditor
  orgName: text('org_name').notNull().default('ProofFlow Open Source'),
  orgId: text('org_id'), // server-managed org identifier (never user-editable via /settings)
  notificationPrefs: jsonb('notification_prefs')
    .$type<{
      emailCritical: boolean;
      emailTampering: boolean;
      webhookEnabled: boolean;
      webhookUrl: string;
      digestCadence: 'realtime' | 'hourly' | 'daily';
    }>()
    .notNull()
    .default({
      emailCritical: true,
      emailTampering: true,
      webhookEnabled: false,
      webhookUrl: '',
      digestCadence: 'realtime',
    }),
  securityPrefs: jsonb('security_prefs')
    .$type<{
      autoVerifyOnComplete: boolean;
      strictAgentAllowlist: boolean;
      requireSignedIngestion: boolean;
      retentionDays: number;
    }>()
    .notNull()
    .default({
      autoVerifyOnComplete: true,
      strictAgentAllowlist: true,
      requireSignedIngestion: true,
      retentionDays: 90,
    }),
  projectConfig: jsonb('project_config')
    .$type<{
      projectName: string;
      environment: 'development' | 'staging' | 'production';
      defaultHashAlgorithm: string;
      allowedTools: string[];
    }>()
    .notNull()
    .default({
      projectName: 'proofflow-core',
      environment: 'development',
      defaultHashAlgorithm: 'SHA-256',
      allowedTools: [
        'Search API',
        'Document Reader',
        'Knowledge Database',
        'Citation Verifier',
      ],
    }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const apiKeys = pgTable(
  'api_keys',
  {
    id: serial('id').primaryKey(),
    keyId: text('key_id').notNull().unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    roleScope: text('role_scope').notNull().default('ingest'), // ingest | read | admin
    isActive: boolean('is_active').notNull().default(true),
    expiresAt: timestamp('expires_at'),
    revokedAt: timestamp('revoked_at'),
    rotatedFromKeyId: text('rotated_from_key_id'),
    lastUsedAt: timestamp('last_used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('api_keys_user_idx').on(table.userId),
    index('api_keys_expires_idx').on(table.expiresAt),
    uniqueIndex('api_keys_hash_unique_idx').on(table.keyHash),
  ],
);

export const workflows = pgTable(
  'workflows',
  {
    id: serial('id').primaryKey(),
    workflowId: text('workflow_id').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    status: text('status').notNull().default('active'), // active | paused | archived
    ownerId: integer('owner_id').references(() => users.id, { onDelete: 'set null' }),
    orgId: text('org_id'),
    isDemo: boolean('is_demo').notNull().default(false),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('workflows_status_idx').on(table.status),
    index('workflows_owner_idx').on(table.ownerId),
    index('workflows_org_idx').on(table.orgId),
  ],
);

export const agents = pgTable('agents', {
  id: serial('id').primaryKey(),
  agentId: text('agent_id').notNull().unique(),
  name: text('name').notNull(),
  agentType: text('agent_type').notNull(), // researcher | analyst | verifier | orchestrator | synthesizer
  description: text('description').notNull().default(''),
  modelHint: text('model_hint').notNull().default('multi-agent-runtime'),
  isRegistered: boolean('is_registered').notNull().default(true),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const executions = pgTable(
  'executions',
  {
    id: serial('id').primaryKey(),
    executionId: text('execution_id').notNull().unique(),
    workflowId: integer('workflow_id')
      .references(() => workflows.id, { onDelete: 'cascade' })
      .notNull(),
    prompt: text('prompt').notNull(),
    finalResponse: text('final_response'),
    status: text('status').notNull().default('running'), // running | success | failed
    integrityStatus: text('integrity_status').notNull().default('unverified'), // verified | tampered | unverified | invalid | empty | unsupported_version
    startedAt: timestamp('started_at').defaultNow().notNull(),
    endedAt: timestamp('ended_at'),
    durationMs: integer('duration_ms').notNull().default(0),
    totalEvents: integer('total_events').notNull().default(0),
    isDemo: boolean('is_demo').notNull().default(false),
    ownerId: integer('owner_id').references(() => users.id, { onDelete: 'set null' }),
    orgId: text('org_id'),
    triggeredBy: text('triggered_by').notNull().default('system-demo'),
    commitmentVersion: text('commitment_version'),
    merkleRoot: text('merkle_root'),
    finalEventHash: text('final_event_hash'),
    commitmentSignature: text('commitment_signature'),
    signingKeyId: text('signing_key_id'),
    committedAt: timestamp('committed_at'),
    finalizedAt: timestamp('finalized_at'),
  },
  (table) => [
    index('executions_workflow_idx').on(table.workflowId),
    index('executions_owner_idx').on(table.ownerId),
    index('executions_org_idx').on(table.orgId),
    index('executions_status_idx').on(table.status),
    index('executions_started_idx').on(table.startedAt),
    index('executions_signing_key_idx').on(table.signingKeyId),
    index('executions_finalized_idx').on(table.finalizedAt),
  ],
);

export const executionEvents = pgTable(
  'execution_events',
  {
    id: serial('id').primaryKey(),
    eventId: text('event_id').notNull().unique(),
    executionId: integer('execution_id')
      .references(() => executions.id, { onDelete: 'cascade' })
      .notNull(),
    sequenceIndex: integer('sequence_index').notNull(),
    parentEventId: text('parent_event_id'),
    agentId: text('agent_id'),
    agentName: text('agent_name').notNull(),
    eventType: text('event_type').notNull(), // user_request | agent_start | tool_call | tool_result | agent_handoff | agent_decision | verification_check | final_response | error
    label: text('label').notNull(),
    inputPayload: jsonb('input_payload').$type<Record<string, unknown>>().notNull(),
    outputPayload: jsonb('output_payload').$type<Record<string, unknown>>().notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull(),
    status: text('status').notNull().default('success'), // success | failed | warning
    durationMs: integer('duration_ms').notNull().default(0),
    eventTimestamp: text('event_timestamp').notNull(), // canonical ISO string used in SHA-256 digest
    prevHash: text('prev_hash').notNull(),
    eventHash: text('event_hash').notNull(),
    hashVersion: text('hash_version').notNull().default('pf-ev-v1'), // existing rows remain pf-ev-v1; new rows write pf-ev-v2
    idempotencyKey: text('idempotency_key'),
    originalBackup: jsonb('original_backup').$type<Record<string, unknown> | null>(),
    isTamperedDemo: boolean('is_tampered_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('exec_events_execution_idx').on(table.executionId),
    uniqueIndex('exec_events_seq_unique_idx').on(table.executionId, table.sequenceIndex),
    uniqueIndex('exec_events_idempotency_unique_idx').on(table.executionId, table.idempotencyKey),
  ],
);

export const toolInvocations = pgTable(
  'tool_invocations',
  {
    id: serial('id').primaryKey(),
    invocationId: text('invocation_id').notNull().unique(),
    executionId: integer('execution_id')
      .references(() => executions.id, { onDelete: 'cascade' })
      .notNull(),
    eventId: text('event_id')
      .notNull()
      .references(() => executionEvents.eventId, { onDelete: 'cascade' }),
    toolName: text('tool_name').notNull(),
    callingAgent: text('calling_agent').notNull(),
    inputMetadata: jsonb('input_metadata').$type<Record<string, unknown>>().notNull(),
    outputMetadata: jsonb('output_metadata').$type<Record<string, unknown>>().notNull(),
    durationMs: integer('duration_ms').notNull().default(0),
    status: text('status').notNull().default('success'), // success | failed | timeout
    invokedAt: timestamp('invoked_at').defaultNow().notNull(),
  },
  (table) => [
    index('tool_inv_execution_idx').on(table.executionId),
    index('tool_inv_event_idx').on(table.eventId),
    index('tool_inv_tool_idx').on(table.toolName),
  ],
);

export const integrityChecks = pgTable(
  'integrity_checks',
  {
    id: serial('id').primaryKey(),
    checkId: text('check_id').notNull().unique(),
    executionId: integer('execution_id')
      .references(() => executions.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull(), // verified | tampered | invalid | empty | unsupported_version
    totalEventsChecked: integer('total_events_checked').notNull(),
    validEventsCount: integer('valid_events_count').notNull(),
    firstBrokenEventId: text('first_broken_event_id'),
    affectedEventIds: jsonb('affected_event_ids').$type<string[]>().notNull(),
    details: jsonb('details')
      .$type<
        Array<{
          eventId: string;
          sequenceIndex: number;
          label: string;
          hashVersion?: string;
          storedPrevHash: string;
          expectedPrevHash: string;
          storedHash: string;
          recomputedHash: string;
          prevLinkValid: boolean;
          digestValid: boolean;
          parentValid: boolean;
          sequenceValid?: boolean;
          uniqueEventId?: boolean;
          executionIdValid?: boolean;
          hashFormatValid?: boolean;
          timestampValid?: boolean;
          issue: string | null;
        }>
      >()
      .notNull(),
    summary: text('summary').notNull(),
    checkedBy: text('checked_by').notNull().default('proofflow-verifier'),
    checkedAt: timestamp('checked_at').defaultNow().notNull(),
  },
  (table) => [index('integrity_exec_idx').on(table.executionId)],
);

export const anomalies = pgTable(
  'anomalies',
  {
    id: serial('id').primaryKey(),
    alertId: text('alert_id').notNull().unique(),
    executionId: integer('execution_id').references(() => executions.id, { onDelete: 'cascade' }),
    executionRef: text('execution_ref'),
    eventId: text('event_id').references(() => executionEvents.eventId, { onDelete: 'set null' }),
    anomalyType: text('anomaly_type').notNull(), // unexpected_tool | unknown_agent | broken_hash_chain | missing_parent | repeated_tool_failure | unusual_sequence | unexpected_termination
    severity: text('severity').notNull(), // critical | high | medium | low | informational
    description: text('description').notNull(),
    detectionReason: text('detection_reason').notNull(),
    status: text('status').notNull().default('open'), // open | investigating | acknowledged
    detectedAt: timestamp('detected_at').defaultNow().notNull(),
    acknowledgedBy: text('acknowledged_by'),
    acknowledgedAt: timestamp('acknowledged_at'),
    resolutionNotes: text('resolution_notes'),
  },
  (table) => [
    index('anomalies_severity_idx').on(table.severity),
    index('anomalies_status_idx').on(table.status),
    index('anomalies_execution_idx').on(table.executionId),
    index('anomalies_event_idx').on(table.eventId),
  ],
);

export const securityAuditLogs = pgTable(
  'security_audit_logs',
  {
    id: serial('id').primaryKey(),
    auditId: text('audit_id').notNull().unique(),
    requestId: text('request_id'),
    action: text('action').notNull(),
    severity: text('severity').notNull().default('info'), // info | warning | high | critical
    outcome: text('outcome').notNull(), // success | denied | failure
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorKeyId: text('actor_key_id'),
    actorRole: text('actor_role'),
    actorLabel: text('actor_label'),
    orgId: text('org_id'),
    resourceType: text('resource_type'),
    resourceId: text('resource_id'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    reason: text('reason'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('sec_audit_action_idx').on(table.action),
    index('sec_audit_severity_idx').on(table.severity),
    index('sec_audit_actor_idx').on(table.actorUserId),
    index('sec_audit_resource_idx').on(table.resourceId),
    index('sec_audit_created_idx').on(table.createdAt),
  ],
);

export const publicProofShares = pgTable(
  'public_proof_shares',
  {
    id: serial('id').primaryKey(),
    shareId: text('share_id').notNull().unique(),
    executionId: text('execution_id').notNull(),
    workflowId: text('workflow_id').notNull(),
    ownerId: integer('owner_id').references(() => users.id, { onDelete: 'set null' }),
    orgId: text('org_id'),
    title: text('title').notNull(),
    proofFingerprint: text('proof_fingerprint').notNull(),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    isRevoked: boolean('is_revoked').notNull().default(false),
    revokedAt: timestamp('revoked_at'),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('public_proof_exec_idx').on(table.executionId),
    index('public_proof_owner_idx').on(table.ownerId),
    index('public_proof_org_idx').on(table.orgId),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  apiKeys: many(apiKeys),
  workflows: many(workflows),
}));

export const workflowsRelations = relations(workflows, ({ one, many }) => ({
  owner: one(users, { fields: [workflows.ownerId], references: [users.id] }),
  executions: many(executions),
}));

export const executionsRelations = relations(executions, ({ one, many }) => ({
  workflow: one(workflows, { fields: [executions.workflowId], references: [workflows.id] }),
  events: many(executionEvents),
  toolInvocations: many(toolInvocations),
  integrityChecks: many(integrityChecks),
  anomalies: many(anomalies),
}));
