import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  agents,
  anomalies,
  apiKeys,
  executionEvents,
  executions,
  integrityChecks,
  securityAuditLogs,
  toolInvocations,
  users,
  workflows,
} from '../db/schema.ts';
import {
  canAccessTenantResource,
  canMintApiKeyScope,
  createAuthHandlers,
  getOrCreateUserFromToken,
  hashApiKey,
  isTamperDemoEnabled,
  optionalAuth as defaultOptionalAuth,
  requireAuth as defaultRequireAuth,
  requireAuthOrApiKey as defaultRequireAuthOrApiKey,
  requireScope as defaultRequireScope,
  resolveActor as defaultResolveActor,
  type AuthDependencies,
  type AuthRequest,
  type ResolvedActor,
} from '../middleware/auth.ts';
import {
  createInMemoryRateLimitStore,
  createRateLimiter,
  type RateLimitStore,
} from '../middleware/rate-limit.ts';
import {
  extractRequestContext,
  recordSecurityAudit,
  type SecurityAuditWriter,
} from './audit-log.ts';
import { validateExternalWebhookUrl } from './url-safety.ts';
import {
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V1,
  HASH_VERSION_V2,
  verifyExecutionChain,
  type StoredChainEvent,
} from './crypto.ts';
import { computeMerkleRoot } from './merkle.ts';
import {
  buildExecutionCommitment,
  COMMITMENT_VERSION_V1,
  getSigningKeyRegistry,
  type ExecutionCommitmentPayload,
  type SigningKeyRegistry,
} from './signing.ts';
import { buildProofBundle } from './proof-bundle.ts';
import { runProofBundleTamperSuite } from './tamper-demo.ts';
import {
  FIVE_AGENT_ROSTER,
  runMultiAgentWorkflow,
} from './agent-engine.ts';
import {
  DEFAULT_GEMINI_MODEL,
  isGeminiConfigured,
  MissingProviderCredentialsError,
  MOCK_PROVIDER_MODEL,
} from './llm-provider.ts';
import { redactSensitiveData } from './redact.ts';
import { evaluateExecutionAnomalies } from './anomaly-detector.ts';
import { runLiveResearchDemo } from './demo-runner.ts';
import { createInnovationRouter } from './innovation-routes.ts';
import { ensureDemoDataSeeded } from './seed.ts';
import { WS_SUBPROTOCOL, type WsAuthenticatedUser, type WsBroadcaster } from './realtime.ts';
import type {
  AgentDependencyEdgeDTO,
  AgentStatsDTO,
  AnomalyDTO,
  ExecutionEventDTO,
  ExecutionSummary,
  GraphEdgeDTO,
  GraphNodeDTO,
  ToolInvocationDTO,
  ToolStatDTO,
  WorkflowSummary,
} from '../shared/types.ts';

function safeDbError(res: Response, err: unknown, fallback: string) {
  const errObj = err as { code?: unknown; name?: unknown } | null;
  const safeCode = typeof errObj?.code === 'string' ? errObj.code : undefined;
  const safeName = typeof errObj?.name === 'string' ? errObj.name : 'Error';
  console.error(fallback, safeCode ? `${safeName} (${safeCode})` : safeName);
  res.status(500).json({ error: fallback });
}

function getNodeKind(eventType: string, status: string): GraphNodeDTO['data']['nodeKind'] {
  if (status === 'failed' || eventType === 'error') return 'error';
  if (eventType === 'user_request') return 'user';
  if (eventType === 'final_response') return 'output';
  if (eventType === 'verification_check') return 'verification';
  if (eventType === 'tool_call' || eventType === 'tool_result') return 'tool';
  return 'agent';
}

const createWorkflowSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(4).max(600),
  status: z.enum(['active', 'paused', 'archived']).optional().default('active'),
  tags: z.array(z.string().trim().min(1).max(32)).max(8).optional().default([]),
});

const createExecutionSchema = z.object({
  workflowId: z.string().trim().min(2).max(100),
  prompt: z.string().trim().min(2).max(2000),
});

const MAX_EVENT_PAYLOAD_BYTES = Number(process.env.MAX_EVENT_PAYLOAD_BYTES ?? 65_536);

const createEventSchema = z.object({
  executionId: z.string().trim().min(2).max(100),
  parentEventId: z.string().trim().max(120).nullable().optional().default(null),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  expectedSequenceIndex: z.number().int().min(0).optional(),
  sequenceIndex: z.number().int().min(0).optional(),
  agentId: z.string().trim().max(120).nullable().optional().default(null),
  agentName: z.string().trim().min(1).max(120),
  eventType: z.enum([
    'user_request',
    'agent_start',
    'tool_call',
    'tool_result',
    'agent_handoff',
    'agent_decision',
    'verification_check',
    'final_response',
    'error',
  ]),
  label: z.string().trim().min(1).max(140),
  inputPayload: z.record(z.string(), z.unknown()).optional().default({}),
  outputPayload: z.record(z.string(), z.unknown()).optional().default({}),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
  status: z.enum(['success', 'failed', 'warning']).optional().default('success'),
  durationMs: z.number().int().min(0).max(600000).optional().default(0),
});

const updateAnomalySchema = z.object({
  status: z.enum(['open', 'investigating', 'acknowledged']),
  resolutionNotes: z.string().trim().max(500).optional(),
});

const demoRunSchema = z.object({
  prompt: z.string().trim().min(3).max(1000),
  workflowId: z.string().trim().optional(),
  injectTamper: z.boolean().optional().default(false),
});

const tamperDemoSchema = z.object({
  eventId: z.string().trim().optional(),
  note: z.string().trim().max(240).optional(),
});

const runWorkflowSchema = z.object({
  prompt: z.string().trim().min(3).max(2000),
  workflowId: z.string().trim().min(2).max(100).optional(),
  provider: z.enum(['gemini', 'mock']).optional().default('mock'),
  autoFinalize: z.boolean().optional().default(false),
  simulateFailureAt: z
    .enum([
      'Planner Agent',
      'Research Agent',
      'Analysis Agent',
      'Reviewer Agent',
      'Final Response Agent',
    ])
    .optional(),
});

const createApiKeySchema = z.object({
  name: z.string().trim().min(2).max(80),
  roleScope: z.enum(['ingest', 'read', 'admin']).optional().default('ingest'),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

const updateSettingsSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  orgName: z.string().trim().min(1).max(120).optional(),
  notificationPrefs: z
    .object({
      emailCritical: z.boolean(),
      emailTampering: z.boolean(),
      webhookEnabled: z.boolean(),
      webhookUrl: z.string().trim().max(300),
      digestCadence: z.enum(['realtime', 'hourly', 'daily']),
    })
    .optional(),
  securityPrefs: z
    .object({
      autoVerifyOnComplete: z.boolean(),
      strictAgentAllowlist: z.boolean(),
      requireSignedIngestion: z.boolean(),
      retentionDays: z.number().int().min(7).max(3650),
    })
    .optional(),
  projectConfig: z
    .object({
      projectName: z.string().trim().min(2).max(80),
      environment: z.enum(['development', 'staging', 'production']),
      defaultHashAlgorithm: z.string().trim().min(3).max(32),
      allowedTools: z.array(z.string().trim().min(1).max(60)).max(30),
    })
    .optional(),
});

export interface ApiRouterOptions {
  issueWsTicket?: (user: WsAuthenticatedUser) => { ticket: string; expiresInMs: number };
  authDeps?: AuthDependencies;
  signingRegistry?: SigningKeyRegistry;
  rateLimitStore?: RateLimitStore;
  auditWriter?: SecurityAuditWriter;
  rateLimitOverrides?: Partial<Record<string, number>>;
  skipSeed?: boolean;
}

export function createApiRouter(broadcast: WsBroadcaster, options: ApiRouterOptions = {}): Router {
  const router = Router();
  const auditWriter = options.auditWriter ?? options.authDeps?.auditWriter;
  const authHandlers = options.authDeps
    ? createAuthHandlers({ ...options.authDeps, auditWriter })
    : null;
  const optionalAuth = authHandlers?.optionalAuth ?? defaultOptionalAuth;
  const requireAuth = authHandlers?.requireAuth ?? defaultRequireAuth;
  const requireAuthOrApiKey = authHandlers?.requireAuthOrApiKey ?? defaultRequireAuthOrApiKey;
  const requireScope = authHandlers?.requireScope ?? defaultRequireScope;
  const requireRole =
    authHandlers?.requireRole ??
    ((roles: readonly ('admin' | 'developer' | 'auditor')[]) =>
      requireScope(['read'], { allowedRoles: roles, requireUserSession: true }));
  const resolveActor = authHandlers?.resolveActor ?? defaultResolveActor;
  const signingRegistry = options.signingRegistry ?? getSigningKeyRegistry();

  const limitFn = createRateLimiter(options.rateLimitStore ?? createInMemoryRateLimitStore());
  const rl = (name: string, defaultLimit: number, windowMs = 60_000) => {
    const envKey = `RATE_LIMIT_${name.toUpperCase()}`;
    const envVal = Number(process.env[envKey]);
    const limit =
      options.rateLimitOverrides?.[name] ??
      (Number.isFinite(envVal) && envVal > 0 ? Math.floor(envVal) : defaultLimit);
    return limitFn({
      name,
      limit,
      windowMs,
      onExceeded: (req, info) => {
        const ctx = extractRequestContext(req);
        const authReq = req as AuthRequest;
        void recordSecurityAudit(
          {
            action: 'rate_limit.exceeded',
            severity: 'warning',
            outcome: 'denied',
            ...ctx,
            actorUserId: authReq.resolvedActor?.userId ?? authReq.userRecord?.id ?? null,
            actorKeyId: authReq.resolvedActor?.keyId ?? authReq.apiKeyRecord?.keyId ?? null,
            actorLabel: authReq.actorLabel ?? null,
            reason: `Rate limit '${name}' exceeded (${info.limit} per ${windowMs}ms).`,
            metadata: { policy: name, method: req.method, path: req.path },
          },
          auditWriter,
        );
      },
    });
  };

  async function resolveReadActor(req: AuthRequest): Promise<ResolvedActor | null> {
    if (req.headers['x-api-key'] && !req.apiKeyRecord && !req.user) {
      // Allow optional API-key auth on read endpoints if presented
      try {
        const keyHeader = String(req.headers['x-api-key']).trim();
        if (keyHeader) {
          const digest = hashApiKey(keyHeader);
          const [keyRow] = await db
            .select({
              id: apiKeys.id,
              keyId: apiKeys.keyId,
              userId: apiKeys.userId,
              roleScope: apiKeys.roleScope,
              name: apiKeys.name,
              isActive: apiKeys.isActive,
              expiresAt: apiKeys.expiresAt,
              revokedAt: apiKeys.revokedAt,
            })
            .from(apiKeys)
            .where(and(eq(apiKeys.keyHash, digest), eq(apiKeys.isActive, true)));
          if (
            keyRow &&
            !keyRow.revokedAt &&
            (!keyRow.expiresAt || keyRow.expiresAt.getTime() > Date.now())
          ) {
            req.apiKeyRecord = {
              keyId: keyRow.keyId,
              userId: keyRow.userId,
              roleScope: keyRow.roleScope,
              name: keyRow.name,
            };
            req.actorLabel = `api-key:${keyRow.name}`;
          }
        }
      } catch {
        // Leave actor null on lookup errors so private resources fail closed.
      }
    }
    try {
      return await resolveActor(req);
    } catch {
      return null;
    }
  }

  function auditOwnershipViolation(
    req: AuthRequest,
    actor: ResolvedActor | null,
    resourceType: string,
    resourceId: string,
    reason: string,
  ) {
    const ctx = extractRequestContext(req);
    void recordSecurityAudit(
      {
        action: 'ownership.violation',
        severity: 'high',
        outcome: 'denied',
        ...ctx,
        actorUserId: actor?.userId ?? null,
        actorKeyId: actor?.keyId ?? null,
        actorRole: actor?.role ?? null,
        actorLabel: actor?.label ?? null,
        orgId: actor?.orgId ?? null,
        resourceType,
        resourceId,
        reason,
      },
      auditWriter,
    );
  }

  // Lazily ensure demonstration dataset exists on first API request (never crashes startup)
  let seedPromise: Promise<void> | null = null;
  if (!options.skipSeed) {
    router.use(async (_req, _res, next) => {
      try {
        if (!seedPromise) {
          seedPromise = ensureDemoDataSeeded().catch((err) => {
            seedPromise = null;
            throw err;
          });
        }
        await seedPromise;
        next();
      } catch (err) {
        const safeName = err instanceof Error ? err.name : 'Error';
        console.error('Database initialization error:', safeName);
        next();
      }
    });
  }

  // SHORT-LIVED SINGLE-USE WEBSOCKET TICKET (avoids putting secrets/API keys in WS URLs)
  router.post(
    '/ws-ticket',
    rl('auth', 60),
    requireAuthOrApiKey,
    requireScope(['read', 'ingest', 'admin']),
    async (req: AuthRequest, res) => {
      if (!options.issueWsTicket) {
        res.status(503).json({ error: 'Real-time stream tickets are not available.' });
        return;
      }
      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }
        const issued = options.issueWsTicket({
          userId: actor.userId,
          role: actor.role,
          orgId: actor.orgId ?? null,
          uid: actor.uid,
          email: actor.email,
          label: actor.label,
        });
        res.json({
          ticket: issued.ticket,
          expiresInMs: issued.expiresInMs,
          subprotocol: WS_SUBPROTOCOL,
        });
      } catch (err) {
        safeDbError(res, err, 'Failed to issue WebSocket connection ticket.');
      }
    },
  );

  // Helper to hydrate ExecutionSummary records (optionally filtered to authorized tenant scope)
  async function loadExecutionSummaries(
    filterWorkflowDbId?: number,
    actor?: ResolvedActor | null,
    enforceTenant = false,
  ): Promise<ExecutionSummary[]> {
    const wfRows = await db.select().from(workflows);
    const wfMap = new Map(wfRows.map((w) => [w.id, w]));

    const execQuery = filterWorkflowDbId
      ? db
          .select()
          .from(executions)
          .where(eq(executions.workflowId, filterWorkflowDbId))
          .orderBy(desc(executions.startedAt))
      : db.select().from(executions).orderBy(desc(executions.startedAt));

    const rawExecRows = await execQuery;
    const execRows = enforceTenant
      ? rawExecRows.filter((row) => {
          const wf = wfMap.get(row.workflowId);
          return canAccessTenantResource(
            actor ?? null,
            {
              isDemo: row.isDemo,
              ownerId: row.ownerId ?? wf?.ownerId ?? null,
              orgId: row.orgId ?? wf?.orgId ?? null,
              triggeredBy: row.triggeredBy,
            },
            'read',
          );
        })
      : rawExecRows;
    const allEvents = await db
      .select({
        executionId: executionEvents.executionId,
        agentName: executionEvents.agentName,
        eventType: executionEvents.eventType,
      })
      .from(executionEvents);

    const agentSets = new Map<number, Set<string>>();
    const toolCounts = new Map<number, number>();

    for (const ev of allEvents) {
      if (!agentSets.has(ev.executionId)) {
        agentSets.set(ev.executionId, new Set());
      }
      if (ev.agentName !== 'User Request' && ev.agentName !== 'System Output') {
        agentSets.get(ev.executionId)!.add(ev.agentName);
      }
      if (ev.eventType === 'tool_call') {
        toolCounts.set(ev.executionId, (toolCounts.get(ev.executionId) ?? 0) + 1);
      }
    }

    return execRows.map((row) => {
      const wf = wfMap.get(row.workflowId);
      const agentsList = Array.from(agentSets.get(row.id) ?? []);
      return {
        id: row.id,
        executionId: row.executionId,
        workflowDbId: row.workflowId,
        workflowId: wf?.workflowId ?? 'unknown',
        workflowName: wf?.name ?? 'Unknown Workflow',
        prompt: row.prompt,
        finalResponse: row.finalResponse,
        status: row.status as ExecutionSummary['status'],
        integrityStatus: row.integrityStatus as ExecutionSummary['integrityStatus'],
        startedAt: row.startedAt.toISOString(),
        endedAt: row.endedAt ? row.endedAt.toISOString() : null,
        durationMs: row.durationMs,
        totalEvents: row.totalEvents,
        isDemo: row.isDemo,
        triggeredBy: row.triggeredBy,
        agentCount: agentsList.length,
        toolCount: toolCounts.get(row.id) ?? 0,
        agents: agentsList,
        commitmentVersion: row.commitmentVersion ?? null,
        merkleRoot: row.merkleRoot ?? null,
        finalEventHash: row.finalEventHash ?? null,
        commitmentSignature: row.commitmentSignature ?? null,
        signingKeyId: row.signingKeyId ?? null,
        committedAt: row.committedAt ? row.committedAt.toISOString() : null,
        finalizedAt: row.finalizedAt ? row.finalizedAt.toISOString() : null,
      };
    });
  }

  function toStoredChainEvents(executionRef: string, rows: Array<typeof executionEvents.$inferSelect>): StoredChainEvent[] {
    return rows.map((ev) => ({
      hashVersion: ev.hashVersion ?? HASH_VERSION_V1,
      eventId: ev.eventId,
      executionRef,
      sequenceIndex: ev.sequenceIndex,
      parentEventId: ev.parentEventId,
      agentId: ev.agentId ?? null,
      agentName: ev.agentName,
      eventType: ev.eventType,
      label: ev.label,
      inputPayload: ev.inputPayload,
      outputPayload: ev.outputPayload,
      metadata: ev.metadata,
      status: ev.status,
      durationMs: ev.durationMs,
      eventTimestamp: ev.eventTimestamp,
      prevHash: ev.prevHash,
      eventHash: ev.eventHash,
    }));
  }

  // Health
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'proofflow-api', version: 'v1' });
  });

  // Public signing key metadata (public keys only)
  router.get('/keys', (_req, res) => {
    res.json({
      issuer: 'proofflow',
      algorithm: 'Ed25519',
      signingConfigured: Boolean(signingRegistry.activeSigner),
      keys: signingRegistry.getPublicKeys(),
    });
  });

  // Available multi-agent execution providers (no secret values exposed)
  router.get('/providers', (_req, res) => {
    res.json({
      providers: [
        {
          id: 'gemini',
          label: 'Gemini (Server-Side)',
          model: DEFAULT_GEMINI_MODEL,
          isMock: false,
          configured: isGeminiConfigured(),
        },
        {
          id: 'mock',
          label: 'Deterministic Mock (Offline)',
          model: MOCK_PROVIDER_MODEL,
          isMock: true,
          configured: true,
        },
      ],
      agents: FIVE_AGENT_ROSTER,
      signingConfigured: Boolean(signingRegistry.activeSigner),
    });
  });

  // RUN REAL OR CLEARLY-LABELLED MOCK 5-AGENT WORKFLOW
  router.post(
    '/workflows/run',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    rl('demo_run', 20),
    async (req: AuthRequest, res) => {
      const parsed = runWorkflowSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid workflow execution request.' });
        return;
      }

      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }

        const workflowRef = parsed.data.workflowId ?? 'wf-research-assistant';
        const [wfRow] = await db
          .select()
          .from(workflows)
          .where(eq(workflows.workflowId, workflowRef));
        if (
          wfRow &&
          !canAccessTenantResource(
            actor,
            { isDemo: wfRow.isDemo, ownerId: wfRow.ownerId, orgId: wfRow.orgId },
            'write',
          )
        ) {
          auditOwnershipViolation(
            req,
            actor,
            'workflow',
            workflowRef,
            'Unauthorized attempt to execute private workflow.',
          );
          res.status(403).json({
            error: 'Forbidden: You do not have permission to execute this private workflow.',
          });
          return;
        }

        if (parsed.data.provider === 'gemini' && !isGeminiConfigured()) {
          res.status(503).json({
            error:
              'Gemini provider is not configured on the server (GEMINI_API_KEY missing). No silent fallback to mock execution.',
          });
          return;
        }

        const result = await runMultiAgentWorkflow({
          prompt: parsed.data.prompt,
          workflowId: workflowRef,
          provider: parsed.data.provider,
          ownerUserId: actor.userId,
          orgId: actor.orgId ?? null,
          triggeredBy: actor.label,
          autoFinalize: parsed.data.autoFinalize,
          signingRegistry,
          simulateFailureAt: parsed.data.simulateFailureAt,
          isDemo: wfRow ? wfRow.isDemo : parsed.data.provider === 'mock',
          broadcast,
        });

        res.status(result.status === 'success' ? 201 : 200).json(result);
      } catch (err) {
        if (err instanceof MissingProviderCredentialsError) {
          res.status(503).json({ error: err.message });
          return;
        }
        const safeMessage =
          err instanceof Error && err.message.startsWith('Gemini provider error')
            ? err.message
            : 'Failed to execute multi-agent workflow.';
        console.error('Multi-agent execution error:', err instanceof Error ? err.name : 'Error');
        res.status(500).json({ error: safeMessage });
      }
    },
  );

  // OVERVIEW
  // OVERVIEW (strictly scoped to demo + authorized tenant records)
  router.get('/overview', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const rangeParam = String(req.query.range ?? '7d');
      const range: '24h' | '7d' | '30d' =
        rangeParam === '24h' || rangeParam === '30d' ? rangeParam : '7d';
      const granParam = String(req.query.granularity ?? (range === '24h' ? 'hourly' : 'daily'));
      const granularity: 'hourly' | 'daily' | 'weekly' =
        granParam === 'hourly' || granParam === 'weekly' ? granParam : 'daily';

      const nowMs = Date.now();
      const rangeMs =
        range === '24h' ? 24 * 3600 * 1000 : range === '7d' ? 7 * 24 * 3600 * 1000 : 30 * 24 * 3600 * 1000;
      const currentStartMs = nowMs - rangeMs;
      const prevStartMs = currentStartMs - rangeMs;
      const comparisonLabel =
        range === '24h' ? 'vs previous 24h' : range === '7d' ? 'vs previous 7 days' : 'vs previous 30 days';

      const allWfRows = await db.select().from(workflows);
      const visibleWfRows = allWfRows.filter((w) =>
        canAccessTenantResource(actor, { isDemo: w.isDemo, ownerId: w.ownerId, orgId: w.orgId }, 'read'),
      );
      const wfCountRow = { count: visibleWfRows.length };
      const allSummaries = await loadExecutionSummaries(undefined, actor, true);
      const visibleExecDbIds = new Set(allSummaries.map((e) => e.id));
      const allAnomalyRows = await db.select().from(anomalies).orderBy(desc(anomalies.detectedAt));
      const anomalyRows = allAnomalyRows.filter((a) => !a.executionId || visibleExecDbIds.has(a.executionId));
      const allToolRows = await db.select().from(toolInvocations);
      const toolRows = allToolRows.filter((t) => visibleExecDbIds.has(t.executionId));
      const allCheckRows = await db
        .select()
        .from(integrityChecks)
        .orderBy(desc(integrityChecks.checkedAt))
        .limit(80);
      const checkRows = allCheckRows.filter((c) => visibleExecDbIds.has(c.executionId)).slice(0, 40);
      const allEventRows = await db
        .select({
          executionId: executionEvents.executionId,
          agentName: executionEvents.agentName,
          durationMs: executionEvents.durationMs,
          status: executionEvents.status,
          eventTimestamp: executionEvents.eventTimestamp,
        })
        .from(executionEvents);
      const eventRows = allEventRows.filter((ev) => visibleExecDbIds.has(ev.executionId));

      const execDbIdToRef = new Map(allSummaries.map((e) => [e.id, e.executionId]));
      const execRefToStartedMs = new Map(
        allSummaries.map((e) => [e.executionId, new Date(e.startedAt).getTime()]),
      );

      // Filter current & previous period executions strictly from real DB timestamps
      const currentSummaries = allSummaries.filter(
        (e) => new Date(e.startedAt).getTime() >= currentStartMs,
      );
      const prevSummaries = allSummaries.filter((e) => {
        const t = new Date(e.startedAt).getTime();
        return t >= prevStartMs && t < currentStartMs;
      });
      const currentExecDbIds = new Set(currentSummaries.map((e) => e.id));
      const prevExecDbIds = new Set(prevSummaries.map((e) => e.id));

      const currentEvents = eventRows.filter((ev) => currentExecDbIds.has(ev.executionId));
      const prevEvents = eventRows.filter((ev) => prevExecDbIds.has(ev.executionId));

      const successfulExecutions = currentSummaries.filter((e) => e.status === 'success').length;
      const failedExecutions = currentSummaries.filter((e) => e.status === 'failed').length;
      const verifiedExecutions = currentSummaries.filter((e) => e.integrityStatus === 'verified').length;
      const tamperedExecutions = currentSummaries.filter((e) => e.integrityStatus === 'tampered').length;
      const pendingExecutions = Math.max(
        0,
        currentSummaries.length - verifiedExecutions - tamperedExecutions,
      );
      const integrityVerificationRate =
        currentSummaries.length > 0
          ? Math.round((verifiedExecutions / currentSummaries.length) * 1000) / 10
          : 0;

      const prevVerifiedCount = prevSummaries.filter((e) => e.integrityStatus === 'verified').length;
      const prevVerifiedRate =
        prevSummaries.length > 0
          ? Math.round((prevVerifiedCount / prevSummaries.length) * 1000) / 10
          : null;

      // Active agents in current & previous periods
      const activeAgentSet = new Set<string>();
      for (const ev of currentEvents) {
        if (ev.agentName !== 'User Request' && ev.agentName !== 'System Output') {
          activeAgentSet.add(ev.agentName);
        }
      }
      const prevAgentSet = new Set<string>();
      for (const ev of prevEvents) {
        if (ev.agentName !== 'User Request' && ev.agentName !== 'System Output') {
          prevAgentSet.add(ev.agentName);
        }
      }

      // Period anomalies
      const currentAnomalies = anomalyRows.filter(
        (a) => a.detectedAt.getTime() >= currentStartMs,
      );
      const prevAnomalies = anomalyRows.filter((a) => {
        const t = a.detectedAt.getTime();
        return t >= prevStartMs && t < currentStartMs;
      });

      const pctDelta = (curr: number, prev: number): number | null => {
        if (prev === 0) return null;
        return Math.round(((curr - prev) / prev) * 1000) / 10;
      };

      const trends = {
        totalExecutionsDeltaPct: pctDelta(currentSummaries.length, prevSummaries.length),
        activeAgentsDeltaPct: pctDelta(activeAgentSet.size, prevAgentSet.size),
        verifiedRateDeltaPts:
          prevVerifiedRate !== null && currentSummaries.length > 0
            ? Math.round((integrityVerificationRate - prevVerifiedRate) * 10) / 10
            : null,
        anomaliesDeltaCount:
          prevSummaries.length > 0 || prevAnomalies.length > 0
            ? currentAnomalies.length - prevAnomalies.length
            : null,
        comparisonLabel,
      };

      // Build activity time-series buckets according to selected granularity
      const buckets = new Map<
        string,
        { label: string; sortTs: number; total: number; success: number; failed: number; events: number }
      >();

      const getBucket = (dt: Date) => {
        if (granularity === 'hourly') {
          const b = new Date(
            Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), dt.getUTCHours()),
          );
          const key = b.toISOString();
          const label = `${String(b.getUTCHours()).padStart(2, '0')}:00`;
          return { key, label, sortTs: b.getTime() };
        }
        if (granularity === 'weekly') {
          const day = dt.getUTCDay();
          const diff = dt.getUTCDate() - day + (day === 0 ? -6 : 1);
          const b = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), diff));
          const key = b.toISOString().slice(0, 10);
          const label = `Wk ${b.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
          return { key, label, sortTs: b.getTime() };
        }
        const b = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
        const key = b.toISOString().slice(0, 10);
        const label = b.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
        return { key, label, sortTs: b.getTime() };
      };

      for (const e of currentSummaries) {
        const dt = new Date(e.startedAt);
        const { key, label, sortTs } = getBucket(dt);
        if (!buckets.has(key)) {
          buckets.set(key, { label, sortTs, total: 0, success: 0, failed: 0, events: 0 });
        }
        const bucket = buckets.get(key)!;
        bucket.total += 1;
        bucket.events += e.totalEvents;
        if (e.status === 'success') bucket.success += 1;
        if (e.status === 'failed') bucket.failed += 1;
      }

      const activitySeries = Array.from(buckets.values())
        .sort((a, b) => a.sortTs - b.sortTs)
        .map(({ label, total, success, failed, events }) => ({
          label,
          total,
          success,
          failed,
          events,
        }));

      // Agent activity distribution & task outcomes (for current range)
      const agentStats = new Map<
        string,
        { execIds: Set<number>; events: number; succeeded: number; failed: number; totalMs: number }
      >();
      for (const ev of currentEvents) {
        if (ev.agentName === 'User Request' || ev.agentName === 'System Output') continue;
        const curr = agentStats.get(ev.agentName) ?? {
          execIds: new Set<number>(),
          events: 0,
          succeeded: 0,
          failed: 0,
          totalMs: 0,
        };
        curr.execIds.add(ev.executionId);
        curr.events += 1;
        if (ev.status === 'failed') curr.failed += 1;
        else curr.succeeded += 1;
        curr.totalMs += ev.durationMs;
        agentStats.set(ev.agentName, curr);
      }

      const agentActivity = Array.from(agentStats.entries())
        .map(([name, s]) => ({
          name,
          executions: s.execIds.size,
          events: s.events,
          succeededTasks: s.succeeded,
          failedTasks: s.failed,
          avgDurationMs: s.events > 0 ? Math.round(s.totalMs / s.events) : 0,
        }))
        .sort((a, b) => b.events - a.events);

      const agentDistribution = agentActivity.map((a) => ({
        name: a.name,
        events: a.events,
        avgDurationMs: a.avgDurationMs,
      }));

      // Tool usage statistics (for current range)
      const currentToolRows = toolRows.filter((inv) => currentExecDbIds.has(inv.executionId));
      const toolMap = new Map<
        string,
        { total: number; success: number; failed: number; totalMs: number; callers: Set<string> }
      >();
      for (const inv of currentToolRows) {
        const entry = toolMap.get(inv.toolName) ?? {
          total: 0,
          success: 0,
          failed: 0,
          totalMs: 0,
          callers: new Set<string>(),
        };
        entry.total += 1;
        if (inv.status === 'success') entry.success += 1;
        else entry.failed += 1;
        entry.totalMs += inv.durationMs;
        entry.callers.add(inv.callingAgent);
        toolMap.set(inv.toolName, entry);
      }

      const toolStats: ToolStatDTO[] = Array.from(toolMap.entries())
        .map(([toolName, s]) => ({
          toolName,
          totalCalls: s.total,
          successCount: s.success,
          failedCount: s.failed,
          avgDurationMs: s.total > 0 ? Math.round(s.totalMs / s.total) : 0,
          successRate: s.total > 0 ? Math.round((s.success / s.total) * 1000) / 10 : 100,
          callers: Array.from(s.callers),
        }))
        .sort((a, b) => b.totalCalls - a.totalCalls);

      // Unified real security & integrity monitoring feed
      const securityEvents: Array<{
        id: string;
        kind: 'verified' | 'integrity_mismatch' | 'anomaly';
        title: string;
        description: string;
        executionId: string | null;
        timestamp: string;
        severity: 'verified' | 'warning' | 'critical' | 'info';
        statusLabel: string;
      }> = [];

      for (const chk of checkRows.slice(0, 12)) {
        const execRef = execDbIdToRef.get(chk.executionId) ?? null;
        if (execRef && (execRefToStartedMs.get(execRef) ?? 0) < currentStartMs && currentSummaries.length > 0) {
          continue;
        }
        const isOk = chk.status === 'verified';
        securityEvents.push({
          id: chk.checkId,
          kind: isOk ? 'verified' : 'integrity_mismatch',
          title: isOk ? 'Execution successfully verified' : 'Execution integrity mismatch',
          description: isOk
            ? `${chk.validEventsCount}/${chk.totalEventsChecked} SHA-256 chained events passed verification.`
            : chk.firstBrokenEventId
              ? `Hash-chain mismatch detected at event ${chk.firstBrokenEventId}.`
              : chk.summary,
          executionId: execRef,
          timestamp: chk.checkedAt.toISOString(),
          severity: isOk ? 'verified' : 'critical',
          statusLabel: isOk ? 'Verified' : 'Critical',
        });
      }

      for (const a of currentAnomalies.slice(0, 12)) {
        const titleMap: Record<string, string> = {
          unexpected_tool: 'Suspicious tool invocation',
          unknown_agent: 'Unknown agent detected',
          broken_hash_chain: 'Execution integrity mismatch',
          missing_parent: 'Missing parent event link',
          repeated_tool_failure: 'Repeated tool failure',
          unusual_sequence: 'Unusual execution sequence',
          unexpected_termination: 'Unexpected workflow termination',
        };
        const sev: 'warning' | 'critical' | 'info' =
          a.severity === 'critical' || a.severity === 'high'
            ? 'critical'
            : a.severity === 'medium'
              ? 'warning'
              : 'info';
        securityEvents.push({
          id: a.alertId,
          kind: 'anomaly',
          title: titleMap[a.anomalyType] ?? 'Security anomaly detected',
          description: a.description,
          executionId: a.executionRef,
          timestamp: a.detectedAt.toISOString(),
          severity: sev,
          statusLabel:
            a.severity.charAt(0).toUpperCase() + a.severity.slice(1),
        });
      }

      securityEvents.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
      );

      const recentAnomalies: AnomalyDTO[] = anomalyRows.slice(0, 8).map((a) => ({
        alertId: a.alertId,
        executionRef: a.executionRef,
        eventId: a.eventId,
        anomalyType: a.anomalyType,
        severity: a.severity as AnomalyDTO['severity'],
        description: a.description,
        detectionReason: a.detectionReason,
        status: a.status as AnomalyDTO['status'],
        detectedAt: a.detectedAt.toISOString(),
        acknowledgedBy: a.acknowledgedBy,
        acknowledgedAt: a.acknowledgedAt ? a.acknowledgedAt.toISOString() : null,
        resolutionNotes: a.resolutionNotes,
      }));

      res.json({
        range,
        granularity,
        totalWorkflows: wfCountRow.count,
        totalExecutions: currentSummaries.length,
        activeAgents: activeAgentSet.size,
        successfulExecutions,
        failedExecutions,
        recordedEvents: currentEvents.length,
        integrityVerificationRate,
        verifiedExecutions,
        tamperedExecutions,
        pendingExecutions,
        detectedAnomalies: currentAnomalies.length,
        openCriticalAnomalies: currentAnomalies.filter(
          (a) => a.status !== 'acknowledged' && (a.severity === 'critical' || a.severity === 'high'),
        ).length,
        trends,
        activitySeries,
        agentDistribution,
        agentActivity,
        toolStats,
        securityEvents: securityEvents.slice(0, 10),
        recentExecutions: currentSummaries,
        recentAnomalies,
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to load overview metrics.');
    }
  });

  // WORKFLOWS (demo + authorized tenant records only)
  router.get('/workflows', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const allWfRows = await db.select().from(workflows).orderBy(desc(workflows.createdAt));
      const wfRows = allWfRows.filter((wf) =>
        canAccessTenantResource(actor, { isDemo: wf.isDemo, ownerId: wf.ownerId, orgId: wf.orgId }, 'read'),
      );
      const wfMap = new Map(wfRows.map((w) => [w.id, w]));
      const rawExecRows = await db.select().from(executions).orderBy(desc(executions.startedAt));
      const execRows = rawExecRows.filter((e) => {
        const wf = wfMap.get(e.workflowId);
        if (!wf) return false;
        return canAccessTenantResource(
          actor,
          {
            isDemo: e.isDemo,
            ownerId: e.ownerId ?? wf.ownerId ?? null,
            orgId: e.orgId ?? wf.orgId ?? null,
            triggeredBy: e.triggeredBy,
          },
          'read',
        );
      });

      const data: WorkflowSummary[] = wfRows.map((wf) => {
        const wfExecs = execRows.filter((e) => e.workflowId === wf.id);
        return {
          id: wf.id,
          workflowId: wf.workflowId,
          name: wf.name,
          description: wf.description,
          status: wf.status,
          isDemo: wf.isDemo,
          tags: wf.tags ?? [],
          createdAt: wf.createdAt.toISOString(),
          updatedAt: wf.updatedAt.toISOString(),
          executionCount: wfExecs.length,
          successCount: wfExecs.filter((e) => e.status === 'success').length,
          failedCount: wfExecs.filter((e) => e.status === 'failed').length,
          lastExecutionAt: wfExecs[0]?.startedAt.toISOString() ?? null,
          lastExecutionId: wfExecs[0]?.executionId ?? null,
        };
      });

      res.json({ workflows: data });
    } catch (err) {
      safeDbError(res, err, 'Failed to load workflows.');
    }
  });

  router.post(
    '/workflows',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    rl('workflow_create', 30),
    async (req: AuthRequest, res) => {
      const parsed = createWorkflowSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid workflow input.', issues: parsed.error.issues });
        return;
      }

      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }
        const ownerId = actor.userId;
        const slug = parsed.data.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 28);
        const workflowId = `wf-${slug || 'custom'}-${crypto.randomBytes(2).toString('hex')}`;

        const [created] = await db
          .insert(workflows)
          .values({
            workflowId,
            name: parsed.data.name,
            description: parsed.data.description,
            status: parsed.data.status,
            tags: parsed.data.tags,
            ownerId,
            orgId: actor.orgId ?? null,
            isDemo: false,
          })
          .returning();

        broadcast(
          'workflow_created',
          { workflowId: created.workflowId, name: created.name },
          { ownerUserId: created.ownerId, orgId: created.orgId, isDemo: false },
        );
        res.status(201).json({
          workflow: {
            ...created,
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
            executionCount: 0,
            successCount: 0,
            failedCount: 0,
            lastExecutionAt: null,
            lastExecutionId: null,
          },
        });
      } catch (err) {
        safeDbError(res, err, 'Failed to create workflow.');
      }
    },
  );

  router.get('/workflows/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const idParam = String(req.params.id);
      const [wf] = await db.select().from(workflows).where(eq(workflows.workflowId, idParam));
      if (!wf) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      if (
        !canAccessTenantResource(
          actor,
          { isDemo: wf.isDemo, ownerId: wf.ownerId, orgId: wf.orgId },
          'read',
        )
      ) {
        auditOwnershipViolation(
          req,
          actor,
          'workflow',
          idParam,
          'Cross-tenant read attempt on private workflow.',
        );
        res.status(actor ? 403 : 401).json({
          error: actor
            ? 'Forbidden: You do not have permission to view this workflow.'
            : 'Unauthorized: Authentication required to view private workflows.',
        });
        return;
      }
      const wfExecutions = await loadExecutionSummaries(wf.id, actor, true);
      res.json({
        workflow: {
          ...wf,
          createdAt: wf.createdAt.toISOString(),
          updatedAt: wf.updatedAt.toISOString(),
          executionCount: wfExecutions.length,
          successCount: wfExecutions.filter((e) => e.status === 'success').length,
          failedCount: wfExecutions.filter((e) => e.status === 'failed').length,
          lastExecutionAt: wfExecutions[0]?.startedAt ?? null,
          lastExecutionId: wfExecutions[0]?.executionId ?? null,
        },
        executions: wfExecutions,
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to load workflow details.');
    }
  });

  // EXECUTIONS (demo + authorized tenant records only)
  router.get('/executions', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const list = await loadExecutionSummaries(undefined, actor, true);
      res.json({ executions: list });
    } catch (err) {
      safeDbError(res, err, 'Failed to load executions.');
    }
  });

  router.post(
    '/executions',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    rl('execution_create', 60),
    async (req: AuthRequest, res) => {
      const parsed = createExecutionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid execution request.', issues: parsed.error.issues });
        return;
      }

      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }
        const [wf] = await db
          .select()
          .from(workflows)
          .where(eq(workflows.workflowId, parsed.data.workflowId));
        if (!wf) {
          res.status(404).json({ error: 'Workflow not found.' });
          return;
        }
        if (
          !canAccessTenantResource(
            actor,
            { isDemo: wf.isDemo, ownerId: wf.ownerId, orgId: wf.orgId },
            'write',
          )
        ) {
          auditOwnershipViolation(
            req,
            actor,
            'workflow',
            wf.workflowId,
            'Unauthorized attempt to create execution on private workflow.',
          );
          res.status(403).json({
            error: 'Forbidden: You do not have permission to create executions for this workflow.',
          });
          return;
        }
        const executionId = `exec-${crypto.randomBytes(4).toString('hex')}`;
        const [created] = await db
          .insert(executions)
          .values({
            executionId,
            workflowId: wf.id,
            prompt: redactSensitiveData(parsed.data.prompt).value,
            status: 'running',
            integrityStatus: 'unverified',
            isDemo: false,
            ownerId: actor.userId,
            orgId: actor.orgId ?? wf.orgId ?? null,
            triggeredBy: actor.label,
          })
          .returning();

        broadcast(
          'execution_started',
          { executionId: created.executionId, workflowId: wf.workflowId },
          {
            executionId: created.executionId,
            ownerUserId: created.ownerId,
            orgId: created.orgId,
            isDemo: false,
          },
        );
        res.status(201).json({
          execution: {
            executionId: created.executionId,
            workflowId: wf.workflowId,
            status: created.status,
            startedAt: created.startedAt.toISOString(),
          },
        });
      } catch (err) {
        safeDbError(res, err, 'Failed to create execution.');
      }
    },
  );

  router.get('/executions/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const idParam = String(req.params.id);
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, idParam));
      if (!execRow) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.id, execRow.workflowId));
      if (
        !canAccessTenantResource(
          actor,
          {
            isDemo: execRow.isDemo,
            ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
            orgId: execRow.orgId ?? wfRow?.orgId ?? null,
            triggeredBy: execRow.triggeredBy,
          },
          'read',
        )
      ) {
        auditOwnershipViolation(
          req,
          actor,
          'execution',
          idParam,
          'Cross-tenant read attempt on private execution.',
        );
        res.status(actor ? 403 : 401).json({
          error: actor
            ? 'Forbidden: You do not have permission to view this execution.'
            : 'Unauthorized: Authentication required to view private executions.',
        });
        return;
      }

      const list = await loadExecutionSummaries(execRow.workflowId, actor, true);
      const found = list.find((e) => e.executionId === idParam);
      if (!found) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const latestChecks = await db
        .select()
        .from(integrityChecks)
        .where(eq(integrityChecks.executionId, found.id))
        .orderBy(desc(integrityChecks.checkedAt))
        .limit(5);

      res.json({
        execution: found,
        integrityChecks: latestChecks.map((c) => ({
          checkId: c.checkId,
          executionId: found.executionId,
          status: c.status,
          totalEventsChecked: c.totalEventsChecked,
          validEventsCount: c.validEventsCount,
          firstBrokenEventId: c.firstBrokenEventId,
          affectedEventIds: c.affectedEventIds,
          details: c.details,
          summary: c.summary,
          checkedBy: c.checkedBy,
          checkedAt: c.checkedAt.toISOString(),
        })),
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to load execution.');
    }
  });

  // EVENTS INGESTION (API key or Firebase auth required, rate-limited, idempotent, parent-validated!)
  router.post(
    '/events',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    rl('event_ingest', 180),
    async (req: AuthRequest, res) => {
    const parsed = createEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid event payload.', issues: parsed.error.issues });
      return;
    }

    const serializedSize = Buffer.byteLength(
      JSON.stringify({
        input: parsed.data.inputPayload,
        output: parsed.data.outputPayload,
        meta: parsed.data.metadata,
      }),
      'utf8',
    );
    if (serializedSize > MAX_EVENT_PAYLOAD_BYTES) {
      const ctx = extractRequestContext(req);
      void recordSecurityAudit(
        {
          action: 'ingestion.rejected',
          severity: 'warning',
          outcome: 'denied',
          ...ctx,
          actorLabel: req.actorLabel ?? null,
          resourceType: 'execution',
          resourceId: parsed.data.executionId,
          reason: `Event payload size (${serializedSize} bytes) exceeded max (${MAX_EVENT_PAYLOAD_BYTES}).`,
        },
        auditWriter,
      );
      res.status(413).json({
        error: `Event payload exceeds maximum size of ${MAX_EVENT_PAYLOAD_BYTES} bytes.`,
      });
      return;
    }

    const headerIdempotency = req.headers['idempotency-key'];
    const idempotencyKey =
      parsed.data.idempotencyKey ??
      (typeof headerIdempotency === 'string' && headerIdempotency.trim().length > 0
        ? headerIdempotency.trim().slice(0, 128)
        : null);
    const expectedSequence = parsed.data.expectedSequenceIndex ?? parsed.data.sequenceIndex;

    try {
      const actor = await resolveActor(req);
      if (!actor) {
        res.status(401).json({ error: 'Unauthorized: Authentication required.' });
        return;
      }
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, parsed.data.executionId));
      if (!execRow) {
        res.status(404).json({ error: 'Target execution not found.' });
        return;
      }
      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.id, execRow.workflowId));
      const isAllowed = canAccessTenantResource(
        actor,
        {
          isDemo: execRow.isDemo,
          ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
          orgId: execRow.orgId ?? wfRow?.orgId ?? null,
          triggeredBy: execRow.triggeredBy,
        },
        'write',
      );
      if (!isAllowed) {
        auditOwnershipViolation(
          req,
          actor,
          'execution',
          execRow.executionId,
          'Unauthorized attempt to ingest event into another tenant execution.',
        );
        res.status(403).json({
          error: 'Forbidden: You do not have permission to ingest events for this execution.',
        });
        return;
      }

      if (execRow.finalizedAt) {
        const ctx = extractRequestContext(req);
        void recordSecurityAudit(
          {
            action: 'ingestion.rejected',
            severity: 'warning',
            outcome: 'denied',
            ...ctx,
            actorUserId: actor.userId,
            actorKeyId: actor.keyId ?? null,
            actorRole: actor.role,
            actorLabel: actor.label,
            resourceType: 'execution',
            resourceId: execRow.executionId,
            reason: 'Attempted to append event to finalized execution.',
          },
          auditWriter,
        );
        res.status(409).json({
          error: 'Conflict: Cannot append events to a finalized execution.',
        });
        return;
      }

      const ingested = await db.transaction(async (tx) => {
        // Lock the parent execution row to prevent concurrent sequence/chain forks.
        const lockedResult = await tx.execute(
          sql`SELECT id, execution_id, duration_ms, finalized_at FROM executions WHERE id = ${execRow.id} FOR UPDATE`,
        );
        const lockedRow = lockedResult.rows[0] as
          | { id: number; execution_id: string; duration_ms: number; finalized_at: Date | string | null }
          | undefined;
        if (!lockedRow || lockedRow.finalized_at) {
          throw new Error('EXECUTION_FINALIZED');
        }

        // Idempotency deduplication (safe retries never create duplicate events or break hash chains)
        if (idempotencyKey) {
          const [existingEvent] = await tx
            .select({
              eventId: executionEvents.eventId,
              sequenceIndex: executionEvents.sequenceIndex,
              prevHash: executionEvents.prevHash,
              eventHash: executionEvents.eventHash,
              eventTimestamp: executionEvents.eventTimestamp,
              hashVersion: executionEvents.hashVersion,
            })
            .from(executionEvents)
            .where(
              and(
                eq(executionEvents.executionId, execRow.id),
                eq(executionEvents.idempotencyKey, idempotencyKey),
              ),
            )
            .limit(1);
          if (existingEvent) {
            return { ...existingEvent, deduplicated: true };
          }
        }

        // Enforce parentEventId belongs strictly to this execution (prevents cross-execution links)
        if (parsed.data.parentEventId) {
          const [parentRow] = await tx
            .select({ id: executionEvents.id })
            .from(executionEvents)
            .where(
              and(
                eq(executionEvents.eventId, parsed.data.parentEventId),
                eq(executionEvents.executionId, execRow.id),
              ),
            )
            .limit(1);
          if (!parentRow) {
            throw new Error('INVALID_PARENT_EVENT');
          }
        }

        const [latest] = await tx
          .select({
            sequenceIndex: executionEvents.sequenceIndex,
            eventHash: executionEvents.eventHash,
          })
          .from(executionEvents)
          .where(eq(executionEvents.executionId, execRow.id))
          .orderBy(desc(executionEvents.sequenceIndex))
          .limit(1);

        const sequenceIndex = latest ? latest.sequenceIndex + 1 : 0;
        if (expectedSequence !== undefined && expectedSequence !== sequenceIndex) {
          throw new Error(`INVALID_SEQUENCE:${sequenceIndex}`);
        }
        const prevHash = latest ? latest.eventHash : GENESIS_PREV_HASH;
        const eventId = `evt-${crypto.randomUUID().slice(0, 12)}`;
        const eventTimestamp = new Date().toISOString();

        const redactedInput = redactSensitiveData(parsed.data.inputPayload).value;
        const redactedOutput = redactSensitiveData(parsed.data.outputPayload).value;
        const redactedMeta = redactSensitiveData(parsed.data.metadata).value;

        const eventHash = computeEventHash({
          hashVersion: HASH_VERSION_V2,
          eventId,
          executionRef: execRow.executionId,
          sequenceIndex,
          parentEventId: parsed.data.parentEventId,
          agentId: parsed.data.agentId ?? null,
          agentName: parsed.data.agentName,
          eventType: parsed.data.eventType,
          label: parsed.data.label,
          inputPayload: redactedInput,
          outputPayload: redactedOutput,
          metadata: redactedMeta,
          status: parsed.data.status,
          durationMs: parsed.data.durationMs,
          eventTimestamp,
          prevHash,
        });

        await tx.insert(executionEvents).values({
          eventId,
          executionId: execRow.id,
          sequenceIndex,
          parentEventId: parsed.data.parentEventId,
          agentId: parsed.data.agentId ?? null,
          agentName: parsed.data.agentName,
          eventType: parsed.data.eventType,
          label: parsed.data.label,
          inputPayload: redactedInput,
          outputPayload: redactedOutput,
          metadata: redactedMeta,
          status: parsed.data.status,
          durationMs: parsed.data.durationMs,
          eventTimestamp,
          prevHash,
          eventHash,
          hashVersion: HASH_VERSION_V2,
          idempotencyKey,
        });

        if (parsed.data.eventType === 'tool_call') {
          const toolName =
            typeof redactedMeta.tool === 'string'
              ? redactedMeta.tool
              : parsed.data.label;
          await tx.insert(toolInvocations).values({
            invocationId: `inv-${crypto.randomBytes(6).toString('hex')}`,
            executionId: execRow.id,
            eventId,
            toolName,
            callingAgent: parsed.data.agentName,
            inputMetadata: redactedInput,
            outputMetadata: redactedOutput,
            durationMs: parsed.data.durationMs,
            status: parsed.data.status === 'failed' ? 'failed' : 'success',
          });
        }

        const isFinal = parsed.data.eventType === 'final_response';
        const isFailure = parsed.data.eventType === 'error' || parsed.data.status === 'failed';
        await tx
          .update(executions)
          .set({
            totalEvents: sequenceIndex + 1,
            durationMs: Number(lockedRow.duration_ms ?? 0) + parsed.data.durationMs,
            ...(isFinal
              ? {
                  status: 'success',
                  endedAt: new Date(),
                  finalResponse:
                    typeof redactedOutput.summary === 'string'
                      ? redactedOutput.summary
                      : 'Completed via SDK ingestion.',
                }
              : isFailure
                ? {
                    status: 'failed',
                    endedAt: new Date(),
                    finalResponse:
                      typeof redactedOutput.error === 'string'
                        ? `Failed: ${redactedOutput.error}`
                        : 'Execution failed during ingested step.',
                  }
                : {}),
          })
          .where(eq(executions.id, execRow.id));

        return {
          eventId,
          sequenceIndex,
          prevHash,
          eventHash,
          eventTimestamp,
          hashVersion: HASH_VERSION_V2,
          deduplicated: false,
        };
      });

      if (ingested.deduplicated) {
        res.status(200).json({
          deduplicated: true,
          event: {
            eventId: ingested.eventId,
            executionId: execRow.executionId,
            sequenceIndex: ingested.sequenceIndex,
            hashVersion: ingested.hashVersion,
            prevHash: ingested.prevHash,
            eventHash: ingested.eventHash,
            eventTimestamp: ingested.eventTimestamp,
          },
        });
        return;
      }

      broadcast(
        parsed.data.eventType === 'error' || parsed.data.status === 'failed'
          ? 'execution_failed'
          : parsed.data.eventType === 'agent_handoff'
            ? 'agent_handoff'
            : 'execution_event',
        {
          executionId: execRow.executionId,
          eventId: ingested.eventId,
          sequenceIndex: ingested.sequenceIndex,
          eventType: parsed.data.eventType,
          agentName: parsed.data.agentName,
          label: parsed.data.label,
          status: parsed.data.status,
          durationMs: parsed.data.durationMs,
          eventHash: ingested.eventHash,
          hashVersion: HASH_VERSION_V2,
        },
        {
          executionId: execRow.executionId,
          ownerUserId: execRow.ownerId ?? wfRow?.ownerId ?? null,
          orgId: execRow.orgId ?? wfRow?.orgId ?? null,
          isDemo: execRow.isDemo,
        },
      );

      res.status(201).json({
        deduplicated: false,
        event: {
          eventId: ingested.eventId,
          executionId: execRow.executionId,
          sequenceIndex: ingested.sequenceIndex,
          hashVersion: HASH_VERSION_V2,
          prevHash: ingested.prevHash,
          eventHash: ingested.eventHash,
          eventTimestamp: ingested.eventTimestamp,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'EXECUTION_FINALIZED') {
        res.status(409).json({
          error: 'Conflict: Cannot append events to a finalized execution.',
        });
        return;
      }
      if (err instanceof Error && err.message === 'INVALID_PARENT_EVENT') {
        const ctx = extractRequestContext(req);
        void recordSecurityAudit(
          {
            action: 'ingestion.rejected',
            severity: 'warning',
            outcome: 'denied',
            ...ctx,
            actorLabel: req.actorLabel ?? null,
            resourceType: 'execution',
            resourceId: parsed.data.executionId,
            reason: 'parentEventId missing or belongs to a different execution.',
          },
          auditWriter,
        );
        res.status(422).json({
          error: 'Invalid parentEventId: parent event does not exist in this execution.',
        });
        return;
      }
      if (err instanceof Error && err.message.startsWith('INVALID_SEQUENCE:')) {
        const expected = Number(err.message.split(':')[1]);
        const ctx = extractRequestContext(req);
        void recordSecurityAudit(
          {
            action: 'ingestion.rejected',
            severity: 'warning',
            outcome: 'denied',
            ...ctx,
            actorLabel: req.actorLabel ?? null,
            resourceType: 'execution',
            resourceId: parsed.data.executionId,
            reason: `Sequence mismatch; expected ${expected}.`,
          },
          auditWriter,
        );
        res.status(409).json({
          error: `Sequence conflict: expected sequenceIndex ${expected}.`,
          expectedSequenceIndex: expected,
        });
        return;
      }
      safeDbError(res, err, 'Failed to ingest execution event.');
    }
  });

  // EXECUTION EVENTS LIST (tenant-isolated)
  router.get('/executions/:id/events', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const idParam = String(req.params.id);
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, idParam));
      if (!execRow) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.id, execRow.workflowId));
      if (
        !canAccessTenantResource(
          actor,
          {
            isDemo: execRow.isDemo,
            ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
            orgId: execRow.orgId ?? wfRow?.orgId ?? null,
            triggeredBy: execRow.triggeredBy,
          },
          'read',
        )
      ) {
        auditOwnershipViolation(req, actor, 'execution_events', idParam, 'Cross-tenant read attempt on execution events.');
        res.status(actor ? 403 : 401).json({
          error: actor
            ? 'Forbidden: You do not have permission to view events for this execution.'
            : 'Unauthorized: Authentication required to view private execution events.',
        });
        return;
      }

      const rows = await db
        .select()
        .from(executionEvents)
        .where(eq(executionEvents.executionId, execRow.id))
        .orderBy(asc(executionEvents.sequenceIndex));

      const events: ExecutionEventDTO[] = rows.map((ev) => ({
        id: ev.id,
        eventId: ev.eventId,
        executionDbId: ev.executionId,
        executionId: execRow.executionId,
        sequenceIndex: ev.sequenceIndex,
        parentEventId: ev.parentEventId,
        agentId: ev.agentId,
        agentName: ev.agentName,
        eventType: ev.eventType,
        label: ev.label,
        inputPayload: ev.inputPayload,
        outputPayload: ev.outputPayload,
        metadata: ev.metadata,
        status: ev.status,
        durationMs: ev.durationMs,
        eventTimestamp: ev.eventTimestamp,
        prevHash: ev.prevHash,
        eventHash: ev.eventHash,
        hashVersion: ev.hashVersion ?? HASH_VERSION_V1,
        isTamperedDemo: ev.isTamperedDemo,
        hasBackup: Boolean(ev.originalBackup),
      }));

      res.json({ executionId: execRow.executionId, events });
    } catch (err) {
      safeDbError(res, err, 'Failed to load execution events.');
    }
  });

  // EXECUTION PROVENANCE GRAPH (React Flow, tenant-isolated)
  router.get('/executions/:id/graph', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const idParam = String(req.params.id);
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, idParam));
      if (!execRow) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.id, execRow.workflowId));
      if (
        !canAccessTenantResource(
          actor,
          {
            isDemo: execRow.isDemo,
            ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
            orgId: execRow.orgId ?? wfRow?.orgId ?? null,
            triggeredBy: execRow.triggeredBy,
          },
          'read',
        )
      ) {
        auditOwnershipViolation(req, actor, 'execution_graph', idParam, 'Cross-tenant read attempt on execution graph.');
        res.status(actor ? 403 : 401).json({
          error: actor
            ? 'Forbidden: You do not have permission to view this execution graph.'
            : 'Unauthorized: Authentication required to view private execution graphs.',
        });
        return;
      }

      const rows = await db
        .select()
        .from(executionEvents)
        .where(eq(executionEvents.executionId, execRow.id))
        .orderBy(asc(executionEvents.sequenceIndex));

      const verification = verifyExecutionChain(
        execRow.executionId,
        toStoredChainEvents(execRow.executionId, rows),
      );

      const detailMap = new Map(verification.details.map((d) => [d.eventId, d]));

      const nodes: GraphNodeDTO[] = rows.map((ev, idx) => {
        const d = detailMap.get(ev.eventId);
        let integrityFlag: GraphNodeDTO['data']['integrityFlag'] = 'valid';
        if (d) {
          if (!d.digestValid) integrityFlag = 'tampered';
          else if (!d.prevLinkValid || d.issue) integrityFlag = 'broken_link';
        }
        return {
          id: ev.eventId,
          type: 'proofflowNode',
          position: { x: 260, y: idx * 126 },
          data: {
            event: {
              id: ev.id,
              eventId: ev.eventId,
              executionDbId: ev.executionId,
              executionId: execRow.executionId,
              sequenceIndex: ev.sequenceIndex,
              parentEventId: ev.parentEventId,
              agentId: ev.agentId,
              agentName: ev.agentName,
              eventType: ev.eventType,
              label: ev.label,
              inputPayload: ev.inputPayload,
              outputPayload: ev.outputPayload,
              metadata: ev.metadata,
              status: ev.status,
              durationMs: ev.durationMs,
              eventTimestamp: ev.eventTimestamp,
              prevHash: ev.prevHash,
              eventHash: ev.eventHash,
              isTamperedDemo: ev.isTamperedDemo,
              hasBackup: Boolean(ev.originalBackup),
            },
            integrityFlag,
            nodeKind: getNodeKind(ev.eventType, ev.status),
          },
        };
      });

      const eventIds = new Set(rows.map((r) => r.eventId));
      const edges: GraphEdgeDTO[] = [];
      for (const ev of rows) {
        if (ev.parentEventId && eventIds.has(ev.parentEventId)) {
          const d = detailMap.get(ev.eventId);
          const isBrokenLink = Boolean(d && (!d.prevLinkValid || !d.digestValid || d.issue));
          edges.push({
            id: `edge-${ev.parentEventId}-${ev.eventId}`,
            source: ev.parentEventId,
            target: ev.eventId,
            type: 'smoothstep',
            animated: !isBrokenLink,
            data: { isBrokenLink },
          });
        }
      }

      res.json({
        executionId: execRow.executionId,
        nodes,
        edges,
        verificationStatus: verification.status,
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to build provenance graph.');
    }
  });

  // CRYPTOGRAPHIC VERIFICATION (tenant-isolated, rate-limited, audited)
  router.post(
    '/executions/:id/verify',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    rl('verify', 60),
    async (req: AuthRequest, res) => {
    try {
      const actor = await resolveActor(req);
      if (!actor) {
        res.status(401).json({ error: 'Unauthorized: Authentication required.' });
        return;
      }
      const idParam = String(req.params.id);
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, idParam));
      if (!execRow) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.id, execRow.workflowId));
      if (
        !canAccessTenantResource(
          actor,
          {
            isDemo: execRow.isDemo,
            ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
            orgId: execRow.orgId ?? wfRow?.orgId ?? null,
            triggeredBy: execRow.triggeredBy,
          },
          'write',
        )
      ) {
        auditOwnershipViolation(req, actor, 'execution', idParam, 'Unauthorized execution verification attempt.');
        res.status(403).json({
          error: 'Forbidden: You do not have permission to verify this execution.',
        });
        return;
      }

      const rows = await db
        .select()
        .from(executionEvents)
        .where(eq(executionEvents.executionId, execRow.id))
        .orderBy(asc(executionEvents.sequenceIndex));

      const verification = verifyExecutionChain(
        execRow.executionId,
        toStoredChainEvents(execRow.executionId, rows),
      );

      await db
        .update(executions)
        .set({ integrityStatus: verification.status })
        .where(eq(executions.id, execRow.id));

      const checkId = `chk-${crypto.randomBytes(4).toString('hex')}`;
      const [saved] = await db
        .insert(integrityChecks)
        .values({
          checkId,
          executionId: execRow.id,
          status: verification.status,
          totalEventsChecked: verification.totalEventsChecked,
          validEventsCount: verification.validEventsCount,
          firstBrokenEventId: verification.firstBrokenEventId,
          affectedEventIds: verification.affectedEventIds,
          details: verification.details,
          summary: verification.summary,
          checkedBy: req.actorLabel ?? 'console-verifier',
        })
        .returning();

      // Record broken_hash_chain anomaly if tampered and no open one exists
      if (verification.status === 'tampered' && verification.firstBrokenEventId) {
        const existingAnomalies = await db
          .select()
          .from(anomalies)
          .where(
            and(
              eq(anomalies.executionId, execRow.id),
              eq(anomalies.anomalyType, 'broken_hash_chain'),
              eq(anomalies.status, 'open'),
            ),
          );
        if (existingAnomalies.length === 0) {
          await db.insert(anomalies).values({
            alertId: `alt-${crypto.randomBytes(4).toString('hex')}`,
            executionId: execRow.id,
            executionRef: execRow.executionId,
            eventId: verification.firstBrokenEventId,
            anomalyType: 'broken_hash_chain',
            severity: 'critical',
            description: `Cryptographic hash chain broken at event ${verification.firstBrokenEventId} in ${execRow.executionId}.`,
            detectionReason:
              'Rule PF-CRY-08: SHA-256 recomputed digest or previous-event hash link failed during manual verification.',
            status: 'open',
          });
        }
      }

      if (verification.status !== 'verified') {
        const ctx = extractRequestContext(req);
        void recordSecurityAudit(
          {
            action: 'verification.failed',
            severity: verification.status === 'tampered' ? 'critical' : 'warning',
            outcome: 'failure',
            ...ctx,
            actorUserId: actor.userId,
            actorKeyId: actor.keyId ?? null,
            actorRole: actor.role,
            actorLabel: actor.label,
            orgId: actor.orgId ?? null,
            resourceType: 'execution',
            resourceId: execRow.executionId,
            reason: verification.summary,
            metadata: {
              status: verification.status,
              firstBrokenEventId: verification.firstBrokenEventId,
              validEventsCount: verification.validEventsCount,
              totalEventsChecked: verification.totalEventsChecked,
            },
          },
          auditWriter,
        );
      }

      broadcast(
        'integrity_verified',
        {
          executionId: execRow.executionId,
          status: verification.status,
          checkId: saved.checkId,
        },
        {
          executionId: execRow.executionId,
          ownerUserId: execRow.ownerId ?? wfRow?.ownerId ?? null,
          orgId: execRow.orgId ?? wfRow?.orgId ?? null,
          isDemo: execRow.isDemo,
        },
      );

      res.json({
        report: {
          checkId: saved.checkId,
          executionId: execRow.executionId,
          status: saved.status,
          totalEventsChecked: saved.totalEventsChecked,
          validEventsCount: saved.validEventsCount,
          firstBrokenEventId: saved.firstBrokenEventId,
          affectedEventIds: saved.affectedEventIds,
          details: saved.details,
          summary: saved.summary,
          checkedBy: saved.checkedBy,
          checkedAt: saved.checkedAt.toISOString(),
          hashVersionsSeen: verification.hashVersionsSeen,
        },
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to verify execution integrity.');
    }
  });

  // ATOMIC EXECUTION FINALIZATION (Merkle root + Ed25519 signed commitment)
  router.post(
    '/executions/:id/finalize',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    async (req: AuthRequest, res) => {
      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }
        const signer = signingRegistry.activeSigner;
        if (!signer) {
          res.status(503).json({
            error:
              'Ed25519 signing key is not configured on the server. Set PROOFFLOW_SIGNING_PRIVATE_KEY to finalize executions.',
          });
          return;
        }

        const idParam = String(req.params.id);
        const result = await db.transaction(async (tx) => {
          const lockedResult = await tx.execute(
            sql`SELECT id, execution_id, workflow_id, status, is_demo, owner_id, org_id, triggered_by, finalized_at FROM executions WHERE execution_id = ${idParam} FOR UPDATE`,
          );
          const execRow = lockedResult.rows[0] as
            | {
                id: number;
                execution_id: string;
                workflow_id: number;
                status: string;
                is_demo: boolean;
                owner_id: number | null;
                org_id: string | null;
                triggered_by: string;
                finalized_at: Date | string | null;
              }
            | undefined;

          if (!execRow) {
            return { kind: 'not_found' as const };
          }

          const [wfRow] = await tx
            .select()
            .from(workflows)
            .where(eq(workflows.id, execRow.workflow_id));
          const allowed = canAccessTenantResource(
            actor,
            {
              isDemo: execRow.is_demo,
              ownerId: execRow.owner_id ?? wfRow?.ownerId ?? null,
              orgId: execRow.org_id ?? wfRow?.orgId ?? null,
              triggeredBy: execRow.triggered_by,
            },
            'write',
          );
          if (!allowed) {
            return { kind: 'forbidden' as const };
          }
          if (execRow.finalized_at) {
            return { kind: 'already_finalized' as const };
          }

          const rows = await tx
            .select()
            .from(executionEvents)
            .where(eq(executionEvents.executionId, execRow.id))
            .orderBy(asc(executionEvents.sequenceIndex));

          const chainEvents = toStoredChainEvents(execRow.execution_id, rows);
          const verification = verifyExecutionChain(execRow.execution_id, chainEvents);
          if (verification.status !== 'verified') {
            return { kind: 'verification_failed' as const, verification };
          }

          const orderedHashes = chainEvents.map((e) => e.eventHash);
          const merkleRoot = computeMerkleRoot(orderedHashes);
          const finalEventHash = orderedHashes[orderedHashes.length - 1];
          const committedAt = new Date();
          const commitment = buildExecutionCommitment({
            executionId: execRow.execution_id,
            finalEventHash,
            eventCount: chainEvents.length,
            merkleRoot,
            committedAt: committedAt.toISOString(),
            keyId: signer.keyId,
          });
          const signed = await signer.signCommitment(commitment);

          await tx
            .update(executions)
            .set({
              status: execRow.status === 'running' ? 'success' : execRow.status,
              integrityStatus: 'verified',
              endedAt: committedAt,
              commitmentVersion: COMMITMENT_VERSION_V1,
              merkleRoot,
              finalEventHash,
              commitmentSignature: signed.signature,
              signingKeyId: signed.keyId,
              committedAt,
              finalizedAt: committedAt,
            })
            .where(eq(executions.id, execRow.id));

          return {
            kind: 'finalized' as const,
            executionId: execRow.execution_id,
            ownerUserId: wfRow?.ownerId ?? null,
            isDemo: execRow.is_demo,
            verification,
            signed,
          };
        });

        if (result.kind === 'not_found') {
          res.status(404).json({ error: 'Execution not found.' });
          return;
        }
        if (result.kind === 'forbidden') {
          res.status(403).json({
            error: 'Forbidden: You do not have permission to finalize this execution.',
          });
          return;
        }
        if (result.kind === 'already_finalized') {
          res.status(409).json({ error: 'Conflict: Execution is already finalized.' });
          return;
        }
        if (result.kind === 'verification_failed') {
          res.status(422).json({
            error: `Cannot finalize execution because verification status is '${result.verification.status}'.`,
            verification: result.verification,
          });
          return;
        }

        const ctx = extractRequestContext(req);
        void recordSecurityAudit(
          {
            action: 'execution.finalized',
            severity: 'info',
            outcome: 'success',
            ...ctx,
            actorUserId: actor.userId,
            actorKeyId: actor.keyId ?? null,
            actorRole: actor.role,
            actorLabel: actor.label,
            orgId: actor.orgId ?? null,
            resourceType: 'execution',
            resourceId: result.executionId,
            metadata: {
              signingKeyId: result.signed.keyId,
              merkleRoot: result.signed.commitment.merkle_root,
              eventCount: result.signed.commitment.event_count,
            },
          },
          auditWriter,
        );

        broadcast(
          'execution_finalized',
          {
            executionId: result.executionId,
            merkleRoot: result.signed.commitment.merkle_root,
            signingKeyId: result.signed.keyId,
            eventCount: result.signed.commitment.event_count,
          },
          {
            executionId: result.executionId,
            ownerUserId: result.ownerUserId,
            isDemo: result.isDemo,
          },
        );

        res.json({
          executionId: result.executionId,
          finalized: true,
          commitment: result.signed.commitment,
          signature: result.signed.signature,
          signingKeyId: result.signed.keyId,
          publicKeyPem: result.signed.publicKeyPem,
          verification: result.verification,
        });
      } catch (err) {
        safeDbError(res, err, 'Failed to finalize execution.');
      }
    },
  );

  // ADMIN-ONLY EXPLICIT EXECUTION REOPEN (preserves immutability for ordinary callers)
  router.post(
    '/executions/:id/reopen',
    requireAuth,
    requireRole(['admin']),
    async (req: AuthRequest, res) => {
      try {
        const actor = await resolveActor(req);
        const idParam = String(req.params.id);
        const [execRow] = await db
          .select()
          .from(executions)
          .where(eq(executions.executionId, idParam));
        if (!execRow) {
          res.status(404).json({ error: 'Execution not found.' });
          return;
        }
        if (!execRow.finalizedAt) {
          res.status(409).json({ error: 'Execution is not currently finalized.' });
          return;
        }

        await db
          .update(executions)
          .set({
            status: 'running',
            integrityStatus: 'unverified',
            commitmentVersion: null,
            merkleRoot: null,
            finalEventHash: null,
            commitmentSignature: null,
            signingKeyId: null,
            committedAt: null,
            finalizedAt: null,
          })
          .where(eq(executions.id, execRow.id));

        const ctx = extractRequestContext(req);
        void recordSecurityAudit(
          {
            action: 'execution.reopened',
            severity: 'high',
            outcome: 'success',
            ...ctx,
            actorUserId: actor?.userId ?? null,
            actorRole: actor?.role ?? 'admin',
            actorLabel: req.actorLabel ?? 'admin',
            resourceType: 'execution',
            resourceId: execRow.executionId,
            reason: 'Explicit administrative reopen cleared finalized commitment.',
          },
          auditWriter,
        );

        res.json({
          executionId: execRow.executionId,
          reopened: true,
          reopenedBy: req.actorLabel ?? 'admin',
        });
      } catch (err) {
        safeDbError(res, err, 'Failed to reopen execution.');
      }
    },
  );

  // DOWNLOADABLE INDEPENDENT PROOF BUNDLE (tenant-isolated & rate-limited)
  router.get(
    '/executions/:id/proof-bundle',
    rl('proof_bundle', 60),
    optionalAuth,
    async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const idParam = String(req.params.id);
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, idParam));
      if (!execRow) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.id, execRow.workflowId));
      if (
        !canAccessTenantResource(
          actor,
          {
            isDemo: execRow.isDemo,
            ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
            orgId: execRow.orgId ?? wfRow?.orgId ?? null,
            triggeredBy: execRow.triggeredBy,
          },
          'read',
        )
      ) {
        auditOwnershipViolation(
          req,
          actor,
          'proof_bundle',
          idParam,
          'Unauthorized proof bundle download attempt.',
        );
        res.status(actor ? 403 : 401).json({
          error: actor
            ? 'Forbidden: You do not have permission to download this proof bundle.'
            : 'Unauthorized: Authentication required to download private proof bundles.',
        });
        return;
      }
      if (
        !execRow.finalizedAt ||
        !execRow.merkleRoot ||
        !execRow.finalEventHash ||
        !execRow.commitmentSignature ||
        !execRow.signingKeyId ||
        !execRow.committedAt
      ) {
        res.status(409).json({
          error: 'Execution has not been finalized with a signed commitment yet.',
        });
        return;
      }

      const rows = await db
        .select()
        .from(executionEvents)
        .where(eq(executionEvents.executionId, execRow.id))
        .orderBy(asc(executionEvents.sequenceIndex));

      const chainEvents = toStoredChainEvents(execRow.executionId, rows);
      const commitment: ExecutionCommitmentPayload = {
        commitment_version: COMMITMENT_VERSION_V1,
        execution_id: execRow.executionId,
        final_event_hash: execRow.finalEventHash,
        event_count: chainEvents.length,
        merkle_root: execRow.merkleRoot,
        committed_at: execRow.committedAt.toISOString(),
        key_id: execRow.signingKeyId,
      };
      const publicKeyRecord = signingRegistry.getPublicKeyById(execRow.signingKeyId);

      const bundle = buildProofBundle({
        executionId: execRow.executionId,
        workflowId: wfRow?.workflowId ?? 'unknown',
        events: chainEvents,
        merkleRoot: execRow.merkleRoot,
        finalEventHash: execRow.finalEventHash,
        commitment,
        signature: execRow.commitmentSignature,
        publicKeyRecord,
      });

      res.setHeader(
        'Content-Disposition',
        `attachment; filename="proofflow-proof-${execRow.executionId}.json"`,
      );
      res.setHeader('Content-Type', 'application/json');
      res.json(bundle);
    } catch (err) {
      safeDbError(res, err, 'Failed to generate proof bundle.');
    }
  });

  // NON-DESTRUCTIVE PROOF BUNDLE TAMPER-DETECTION SUITE (operates on cloned copies only)
  router.post(
    '/executions/:id/tamper-bundle-demo',
    requireAuthOrApiKey,
    requireScope(['read', 'ingest', 'admin']),
    rl('verify', 60),
    async (req: AuthRequest, res) => {
      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }
        const idParam = String(req.params.id);
        const [execRow] = await db
          .select()
          .from(executions)
          .where(eq(executions.executionId, idParam));
        if (!execRow) {
          res.status(404).json({ error: 'Execution not found.' });
          return;
        }
        const [wfRow] = await db
          .select()
          .from(workflows)
          .where(eq(workflows.id, execRow.workflowId));
        if (
          !canAccessTenantResource(
            actor,
            {
              isDemo: execRow.isDemo,
              ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
              orgId: execRow.orgId ?? wfRow?.orgId ?? null,
              triggeredBy: execRow.triggeredBy,
            },
            'read',
          )
        ) {
          auditOwnershipViolation(req, actor, 'proof_bundle', idParam, 'Unauthorized tamper-suite access on private execution.');
          res.status(403).json({
            error: 'Forbidden: You do not have permission to inspect this execution bundle.',
          });
          return;
        }
        if (
          !execRow.finalizedAt ||
          !execRow.merkleRoot ||
          !execRow.finalEventHash ||
          !execRow.commitmentSignature ||
          !execRow.signingKeyId ||
          !execRow.committedAt
        ) {
          res.status(409).json({
            error: 'Finalize this execution with an Ed25519 signature before running the bundle tamper suite.',
          });
          return;
        }

        const rows = await db
          .select()
          .from(executionEvents)
          .where(eq(executionEvents.executionId, execRow.id))
          .orderBy(asc(executionEvents.sequenceIndex));
        const chainEvents = toStoredChainEvents(execRow.executionId, rows);
        const commitment: ExecutionCommitmentPayload = {
          commitment_version: COMMITMENT_VERSION_V1,
          execution_id: execRow.executionId,
          final_event_hash: execRow.finalEventHash,
          event_count: chainEvents.length,
          merkle_root: execRow.merkleRoot,
          committed_at: execRow.committedAt.toISOString(),
          key_id: execRow.signingKeyId,
        };
        const publicKeyRecord = signingRegistry.getPublicKeyById(execRow.signingKeyId);
        const bundle = buildProofBundle({
          executionId: execRow.executionId,
          workflowId: wfRow?.workflowId ?? 'unknown',
          events: chainEvents,
          merkleRoot: execRow.merkleRoot,
          finalEventHash: execRow.finalEventHash,
          commitment,
          signature: execRow.commitmentSignature,
          publicKeyRecord,
        });

        const report = runProofBundleTamperSuite(bundle);
        res.json(report);
      } catch (err) {
        safeDbError(res, err, 'Failed to run proof bundle tamper suite.');
      }
    },
  );

  // INTERACTIVE TAMPER DEMONSTRATION (strictly gated by env flag + isDemo === true)
  router.post(
    '/executions/:id/tamper-demo',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    async (req: AuthRequest, res) => {
    if (!isTamperDemoEnabled()) {
      res.status(403).json({
        error: 'Forbidden: Demo tamper simulation is disabled in this environment.',
      });
      return;
    }

    const parsed = tamperDemoSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tamper request.' });
      return;
    }

    try {
      const idParam = String(req.params.id);
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, idParam));
      if (!execRow) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      if (!execRow.isDemo) {
        res.status(403).json({
          error: 'Forbidden: Demo tamper simulation is only permitted on demo executions.',
        });
        return;
      }

      const rows = await db
        .select()
        .from(executionEvents)
        .where(eq(executionEvents.executionId, execRow.id))
        .orderBy(asc(executionEvents.sequenceIndex));

      if (rows.length === 0) {
        res.status(400).json({ error: 'Execution has no events to modify.' });
        return;
      }

      const target =
        rows.find((r) => r.eventId === parsed.data.eventId) ??
        rows[Math.min(Math.floor(rows.length / 2), rows.length - 1)];

      const backup = target.originalBackup ?? {
        outputPayload: target.outputPayload,
        status: target.status,
        label: target.label,
      };

      const tamperedOutput = {
        ...target.outputPayload,
        tampered_field:
          parsed.data.note ||
          '[SIMULATED TAMPER] Unauthorized post-execution edit injected for ProofFlow verification demo.',
        tampered_at: new Date().toISOString(),
      };

      await db
        .update(executionEvents)
        .set({
          outputPayload: tamperedOutput,
          originalBackup: backup,
          isTamperedDemo: true,
        })
        .where(eq(executionEvents.id, target.id));

      // Mark execution as unverified so user explicitly clicks VERIFY EXECUTION to detect it!
      await db
        .update(executions)
        .set({ integrityStatus: 'unverified' })
        .where(eq(executions.id, execRow.id));

      broadcast(
        'execution_tampered_demo',
        {
          executionId: execRow.executionId,
          eventId: target.eventId,
        },
        {
          executionId: execRow.executionId,
          isDemo: true,
        },
      );

      res.json({
        executionId: execRow.executionId,
        modifiedEventId: target.eventId,
        message: `Event ${target.eventId} was intentionally modified without recalculating its SHA-256 hash. Click "Verify Execution" to run detection.`,
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to simulate event tampering.');
    }
  });

  // RESTORE ORIGINAL DEMO EVENT (strictly gated by env flag + isDemo === true)
  router.post(
    '/executions/:id/restore-demo',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    async (req: AuthRequest, res) => {
    if (!isTamperDemoEnabled()) {
      res.status(403).json({
        error: 'Forbidden: Demo restoration is disabled in this environment.',
      });
      return;
    }

    try {
      const idParam = String(req.params.id);
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, idParam));
      if (!execRow) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      if (!execRow.isDemo) {
        res.status(403).json({
          error: 'Forbidden: Demo restoration is only permitted on demo executions.',
        });
        return;
      }

      const rows = await db
        .select()
        .from(executionEvents)
        .where(eq(executionEvents.executionId, execRow.id));

      let restoredCount = 0;
      for (const row of rows) {
        if (row.originalBackup) {
          const backup = row.originalBackup as {
            outputPayload?: Record<string, unknown>;
            status?: string;
            label?: string;
          };
          await db
            .update(executionEvents)
            .set({
              outputPayload: backup.outputPayload ?? row.outputPayload,
              status: backup.status ?? row.status,
              label: backup.label ?? row.label,
              originalBackup: null,
              isTamperedDemo: false,
            })
            .where(eq(executionEvents.id, row.id));
          restoredCount += 1;
        }
      }

      // Auto-acknowledge open broken_hash_chain alerts for this restored demo trace
      if (restoredCount > 0) {
        await db
          .update(executions)
          .set({ integrityStatus: 'unverified' })
          .where(eq(executions.id, execRow.id));
        await db
          .update(anomalies)
          .set({
            status: 'acknowledged',
            acknowledgedBy: req.actorLabel ?? 'demo-restore',
            acknowledgedAt: new Date(),
            resolutionNotes: 'Original event payload restored from demo backup; re-verify chain.',
          })
          .where(
            and(
              eq(anomalies.executionId, execRow.id),
              eq(anomalies.anomalyType, 'broken_hash_chain'),
              eq(anomalies.status, 'open'),
            ),
          );
      }

      res.json({
        executionId: execRow.executionId,
        restoredCount,
        message:
          restoredCount > 0
            ? `Restored ${restoredCount} modified event(s). Click "Verify Execution" to re-check the chain.`
            : 'No modified demo events found to restore.',
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to restore demo event.');
    }
  });

  // RUN LIVE 3-AGENT DEMONSTRATION (rate-limited)
  router.post(
    '/demo/run',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    rl('demo_run', 20),
    async (req: AuthRequest, res) => {
      const parsed = demoRunSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Please provide a valid research prompt (3–1000 characters).' });
        return;
      }

      if (parsed.data.injectTamper && !isTamperDemoEnabled()) {
        res.status(403).json({
          error: 'Forbidden: Demo tamper injection is disabled in this environment.',
        });
        return;
      }

      try {
        const result = await runLiveResearchDemo({
          prompt: parsed.data.prompt,
          workflowId: parsed.data.workflowId,
          injectTamper: parsed.data.injectTamper,
          triggeredBy: req.actorLabel ?? 'interactive-demo',
          broadcast,
        });
        res.status(201).json(result);
      } catch (err) {
        safeDbError(res, err, 'Failed to run research assistant demonstration.');
      }
    },
  );

  // AGENTS + DEPENDENCIES (tenant-isolated)
  router.get('/agents', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const visibleExecs = await loadExecutionSummaries(undefined, actor, true);
      const visibleExecIds = new Set(visibleExecs.map((e) => e.id));
      const regAgents = await db.select().from(agents);
      const allEvents = await db
        .select()
        .from(executionEvents)
        .orderBy(asc(executionEvents.executionId), asc(executionEvents.sequenceIndex));
      const events = allEvents.filter((ev) => visibleExecIds.has(ev.executionId));

      const regMap = new Map(regAgents.map((a) => [a.name.toLowerCase(), a]));
      const statsMap = new Map<
        string,
        {
          agentId: string;
          name: string;
          agentType: string;
          description: string;
          modelHint: string;
          isRegistered: boolean;
          isDemo: boolean;
          execIds: Set<number>;
          events: number;
          success: number;
          failed: number;
          totalMs: number;
          lastActivityAt: string | null;
          toolsUsed: Set<string>;
        }
      >();

      for (const a of regAgents) {
        statsMap.set(a.name.toLowerCase(), {
          agentId: a.agentId,
          name: a.name,
          agentType: a.agentType,
          description: a.description,
          modelHint: a.modelHint,
          isRegistered: a.isRegistered,
          isDemo: a.isDemo,
          execIds: new Set(),
          events: 0,
          success: 0,
          failed: 0,
          totalMs: 0,
          lastActivityAt: null,
          toolsUsed: new Set(),
        });
      }

      const handoffCounts = new Map<string, number>();
      const eventById = new Map<string, string>();

      for (const ev of events) {
        eventById.set(ev.eventId, ev.agentName);
        if (ev.agentName === 'User Request' || ev.agentName === 'System Output') continue;

        const key = ev.agentName.toLowerCase();
        if (!statsMap.has(key)) {
          statsMap.set(key, {
            agentId: ev.agentId ?? `unreg-${key.replace(/[^a-z0-9]+/g, '-')}`,
            name: ev.agentName,
            agentType: 'unregistered',
            description: 'Observed in execution logs without matching registry entry.',
            modelHint: 'unknown',
            isRegistered: regMap.has(key),
            isDemo: true,
            execIds: new Set(),
            events: 0,
            success: 0,
            failed: 0,
            totalMs: 0,
            lastActivityAt: null,
            toolsUsed: new Set(),
          });
        }
        const entry = statsMap.get(key)!;
        entry.execIds.add(ev.executionId);
        entry.events += 1;
        if (ev.status === 'success') entry.success += 1;
        else entry.failed += 1;
        entry.totalMs += ev.durationMs;
        if (!entry.lastActivityAt || ev.eventTimestamp > entry.lastActivityAt) {
          entry.lastActivityAt = ev.eventTimestamp;
        }
        if (ev.eventType === 'tool_call') {
          const tName = typeof ev.metadata.tool === 'string' ? ev.metadata.tool : ev.label;
          entry.toolsUsed.add(tName);
        }

        if (ev.parentEventId) {
          const parentAgent = eventById.get(ev.parentEventId);
          if (parentAgent && parentAgent !== ev.agentName) {
            const pairKey = `${parentAgent}|||${ev.agentName}`;
            handoffCounts.set(pairKey, (handoffCounts.get(pairKey) ?? 0) + 1);
          }
        }
      }

      const agentsList: AgentStatsDTO[] = Array.from(statsMap.values()).map((s) => ({
        agentId: s.agentId,
        name: s.name,
        agentType: s.agentType,
        description: s.description,
        modelHint: s.modelHint,
        isRegistered: s.isRegistered,
        isDemo: s.isDemo,
        executionCount: s.execIds.size,
        eventCount: s.events,
        successRate: s.events > 0 ? Math.round((s.success / s.events) * 1000) / 10 : 100,
        failureRate: s.events > 0 ? Math.round((s.failed / s.events) * 1000) / 10 : 0,
        avgDurationMs: s.events > 0 ? Math.round(s.totalMs / s.events) : 0,
        lastActivityAt: s.lastActivityAt,
        toolsUsed: Array.from(s.toolsUsed),
      }));

      const dependencies: AgentDependencyEdgeDTO[] = Array.from(handoffCounts.entries()).map(
        ([k, count]) => {
          const [source, target] = k.split('|||');
          return { source, target, count };
        },
      );

      res.json({ agents: agentsList, dependencies });
    } catch (err) {
      safeDbError(res, err, 'Failed to load agents.');
    }
  });

  // TOOL ACTIVITY (tenant-isolated)
  router.get('/tools', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const visibleExecs = await loadExecutionSummaries(undefined, actor, true);
      const visibleExecIds = new Set(visibleExecs.map((e) => e.id));
      const allInvRows = await db.select().from(toolInvocations).orderBy(desc(toolInvocations.invokedAt));
      const invRows = allInvRows.filter((inv) => visibleExecIds.has(inv.executionId));
      const execRows = await db.select().from(executions);
      const wfRows = await db.select().from(workflows);
      const wfMap = new Map(wfRows.map((w) => [w.id, w.name]));
      const execMap = new Map(execRows.map((e) => [e.id, e]));

      const invocations: ToolInvocationDTO[] = invRows.map((inv) => {
        const ex = execMap.get(inv.executionId);
        return {
          invocationId: inv.invocationId,
          executionId: ex?.executionId ?? 'unknown',
          workflowName: ex ? (wfMap.get(ex.workflowId) ?? 'Unknown') : 'Unknown',
          eventId: inv.eventId,
          toolName: inv.toolName,
          callingAgent: inv.callingAgent,
          inputMetadata: inv.inputMetadata,
          outputMetadata: inv.outputMetadata,
          durationMs: inv.durationMs,
          status: inv.status,
          invokedAt: inv.invokedAt.toISOString(),
        };
      });

      const toolMap = new Map<
        string,
        { total: number; success: number; failed: number; totalMs: number; callers: Set<string> }
      >();
      for (const inv of invocations) {
        const entry = toolMap.get(inv.toolName) ?? {
          total: 0,
          success: 0,
          failed: 0,
          totalMs: 0,
          callers: new Set<string>(),
        };
        entry.total += 1;
        if (inv.status === 'success') entry.success += 1;
        else entry.failed += 1;
        entry.totalMs += inv.durationMs;
        entry.callers.add(inv.callingAgent);
        toolMap.set(inv.toolName, entry);
      }

      const stats: ToolStatDTO[] = Array.from(toolMap.entries())
        .map(([toolName, s]) => ({
          toolName,
          totalCalls: s.total,
          successCount: s.success,
          failedCount: s.failed,
          avgDurationMs: s.total > 0 ? Math.round(s.totalMs / s.total) : 0,
          successRate: s.total > 0 ? Math.round((s.success / s.total) * 1000) / 10 : 100,
          callers: Array.from(s.callers),
        }))
        .sort((a, b) => b.totalCalls - a.totalCalls);

      res.json({ invocations, stats });
    } catch (err) {
      safeDbError(res, err, 'Failed to load tool activity.');
    }
  });

  // INTEGRITY HISTORY (tenant-isolated)
  router.get('/integrity/checks', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const visibleExecs = await loadExecutionSummaries(undefined, actor, true);
      const visibleExecIds = new Set(visibleExecs.map((e) => e.id));
      const allChecks = await db
        .select()
        .from(integrityChecks)
        .orderBy(desc(integrityChecks.checkedAt))
        .limit(80);
      const checks = allChecks.filter((c) => visibleExecIds.has(c.executionId)).slice(0, 40);
      const execMap = new Map(visibleExecs.map((e) => [e.id, e.executionId]));

      res.json({
        checks: checks.map((c) => ({
          checkId: c.checkId,
          executionId: execMap.get(c.executionId) ?? 'unknown',
          status: c.status,
          totalEventsChecked: c.totalEventsChecked,
          validEventsCount: c.validEventsCount,
          firstBrokenEventId: c.firstBrokenEventId,
          affectedEventIds: c.affectedEventIds,
          details: c.details,
          summary: c.summary,
          checkedBy: c.checkedBy,
          checkedAt: c.checkedAt.toISOString(),
        })),
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to load integrity verification history.');
    }
  });

  // ANOMALIES (tenant-isolated)
  router.get('/anomalies', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveReadActor(req);
      const visibleExecs = await loadExecutionSummaries(undefined, actor, true);
      const visibleExecIds = new Set(visibleExecs.map((e) => e.id));
      const allRows = await db.select().from(anomalies).orderBy(desc(anomalies.detectedAt));
      const rows = allRows.filter(
        (a) =>
          (a.executionId != null && visibleExecIds.has(a.executionId)) ||
          (a.executionId == null && actor?.role === 'admin'),
      );
      const data: AnomalyDTO[] = rows.map((a) => ({
        alertId: a.alertId,
        executionRef: a.executionRef,
        eventId: a.eventId,
        anomalyType: a.anomalyType,
        severity: a.severity as AnomalyDTO['severity'],
        description: a.description,
        detectionReason: a.detectionReason,
        status: a.status as AnomalyDTO['status'],
        detectedAt: a.detectedAt.toISOString(),
        acknowledgedBy: a.acknowledgedBy,
        acknowledgedAt: a.acknowledgedAt ? a.acknowledgedAt.toISOString() : null,
        resolutionNotes: a.resolutionNotes,
      }));
      res.json({ anomalies: data });
    } catch (err) {
      safeDbError(res, err, 'Failed to load anomalies.');
    }
  });

  router.patch(
    '/anomalies/:alertId',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    async (req: AuthRequest, res) => {
      const parsed = updateAnomalySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid anomaly update payload.' });
        return;
      }

      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }
        // Write (ingest) API keys cannot modify security/integrity alerts.
        if (actor.authType === 'api_key' && actor.scope !== 'admin') {
          res.status(403).json({
            error: 'Forbidden: Administrator API key scope is required to update anomaly alerts.',
          });
          return;
        }

        const alertId = String(req.params.alertId);
        const [existing] = await db.select().from(anomalies).where(eq(anomalies.alertId, alertId));
        if (!existing) {
          res.status(404).json({ error: 'Anomaly alert not found.' });
          return;
        }

        // Critical integrity alerts can only be mutated/acknowledged by administrators.
        if (existing.anomalyType === 'broken_hash_chain' && actor.role !== 'admin') {
          res.status(403).json({
            error: 'Forbidden: Only administrators can update critical integrity alerts.',
          });
          return;
        }

        let ownerUserId: number | null = null;
        let isDemoAlert = false;
        if (existing.executionId != null) {
          const [execRow] = await db
            .select()
            .from(executions)
            .where(eq(executions.id, existing.executionId));
          if (execRow) {
            isDemoAlert = execRow.isDemo;
            const [wfRow] = await db
              .select()
              .from(workflows)
              .where(eq(workflows.id, execRow.workflowId));
            ownerUserId = wfRow?.ownerId ?? null;
          }
        }

        if (actor.role !== 'admin' && !isDemoAlert && ownerUserId !== actor.userId) {
          res.status(403).json({
            error: 'Forbidden: You do not have permission to update this anomaly alert.',
          });
          return;
        }

        const [updated] = await db
          .update(anomalies)
          .set({
            status: parsed.data.status,
            resolutionNotes: parsed.data.resolutionNotes ?? existing.resolutionNotes,
            acknowledgedBy:
              parsed.data.status === 'acknowledged'
                ? actor.label
                : existing.acknowledgedBy,
            acknowledgedAt:
              parsed.data.status === 'acknowledged' ? new Date() : existing.acknowledgedAt,
          })
          .where(eq(anomalies.id, existing.id))
          .returning();

        broadcast(
          'anomaly_updated',
          { alertId: updated.alertId, status: updated.status },
          {
            executionId: existing.executionRef ?? undefined,
            ownerUserId,
            isDemo: isDemoAlert,
            adminOnly: existing.anomalyType === 'broken_hash_chain' && !isDemoAlert,
          },
        );

        res.json({
          anomaly: {
            alertId: updated.alertId,
            executionRef: updated.executionRef,
            eventId: updated.eventId,
            anomalyType: updated.anomalyType,
            severity: updated.severity,
            description: updated.description,
            detectionReason: updated.detectionReason,
            status: updated.status,
            detectedAt: updated.detectedAt.toISOString(),
            acknowledgedBy: updated.acknowledgedBy,
            acknowledgedAt: updated.acknowledgedAt ? updated.acknowledgedAt.toISOString() : null,
            resolutionNotes: updated.resolutionNotes,
          },
        });
      } catch (err) {
        safeDbError(res, err, 'Failed to update anomaly status.');
      }
    },
  );

  // AUTHENTICATED USER PROFILE & SETTINGS
  router.get('/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await getOrCreateUserFromToken(req.user!);
      res.json({
        user: {
          uid: userRow.uid,
          email: userRow.email,
          displayName: userRow.displayName,
          role: userRow.role,
          orgName: userRow.orgName,
          notificationPrefs: userRow.notificationPrefs,
          securityPrefs: userRow.securityPrefs,
          projectConfig: userRow.projectConfig,
        },
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to load user profile.');
    }
  });

  router.patch('/settings', requireAuth, async (req: AuthRequest, res) => {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings update.', issues: parsed.error.issues });
      return;
    }

    // SSRF safeguard: validate webhook URL destination even though outbound delivery is not enabled
    if (parsed.data.notificationPrefs?.webhookUrl) {
      const urlCheck = validateExternalWebhookUrl(parsed.data.notificationPrefs.webhookUrl);
      if (!urlCheck.safe) {
        res.status(400).json({
          error: `Invalid webhook URL: ${urlCheck.reason}`,
        });
        return;
      }
    }

    try {
      const userRow = await getOrCreateUserFromToken(req.user!);
      const [updated] = await db
        .update(users)
        .set({
          displayName: parsed.data.displayName ?? userRow.displayName,
          orgName: parsed.data.orgName ?? userRow.orgName,
          // Never allow users to edit orgId or role via /settings!
          notificationPrefs: parsed.data.notificationPrefs ?? userRow.notificationPrefs,
          securityPrefs: parsed.data.securityPrefs ?? userRow.securityPrefs,
          projectConfig: parsed.data.projectConfig ?? userRow.projectConfig,
        })
        .where(eq(users.id, userRow.id))
        .returning();

      res.json({
        user: {
          uid: updated.uid,
          email: updated.email,
          displayName: updated.displayName,
          role: updated.role,
          orgName: updated.orgName,
          notificationPrefs: updated.notificationPrefs,
          securityPrefs: updated.securityPrefs,
          projectConfig: updated.projectConfig,
        },
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to update settings.');
    }
  });

  // SEARCHABLE ADMIN SECURITY AUDIT LOGS (isolated from execution_events)
  router.get(
    '/security/audit-logs',
    requireAuth,
    requireRole(['admin']),
    async (req: AuthRequest, res) => {
      try {
        const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';
        const severityFilter = typeof req.query.severity === 'string' ? req.query.severity.trim() : '';
        const outcomeFilter = typeof req.query.outcome === 'string' ? req.query.outcome.trim() : '';
        const resourceFilter = typeof req.query.resourceId === 'string' ? req.query.resourceId.trim() : '';
        const rawLimit = Number(req.query.limit ?? 50);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 200) : 50;

        const conditions = [];
        if (actionFilter) conditions.push(eq(securityAuditLogs.action, actionFilter));
        if (severityFilter) conditions.push(eq(securityAuditLogs.severity, severityFilter));
        if (outcomeFilter) conditions.push(eq(securityAuditLogs.outcome, outcomeFilter));
        if (resourceFilter) conditions.push(eq(securityAuditLogs.resourceId, resourceFilter));

        const rows = conditions.length
          ? await db
              .select()
              .from(securityAuditLogs)
              .where(and(...conditions))
              .orderBy(desc(securityAuditLogs.createdAt))
              .limit(limit)
          : await db
              .select()
              .from(securityAuditLogs)
              .orderBy(desc(securityAuditLogs.createdAt))
              .limit(limit);

        res.json({
          auditLogs: rows.map((row) => ({
            auditId: row.auditId,
            requestId: row.requestId,
            action: row.action,
            severity: row.severity,
            outcome: row.outcome,
            actorUserId: row.actorUserId,
            actorKeyId: row.actorKeyId,
            actorRole: row.actorRole,
            actorLabel: row.actorLabel,
            orgId: row.orgId,
            resourceType: row.resourceType,
            resourceId: row.resourceId,
            ipAddress: row.ipAddress,
            reason: row.reason,
            metadata: row.metadata,
            createdAt: row.createdAt.toISOString(),
          })),
        });
      } catch (err) {
        safeDbError(res, err, 'Failed to load security audit logs.');
      }
    },
  );

  // API KEY MANAGEMENT (strictly requires Firebase Auth!)
  router.get('/api-keys', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await getOrCreateUserFromToken(req.user!);
      const rows = await db
        .select({
          keyId: apiKeys.keyId,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          roleScope: apiKeys.roleScope,
          isActive: apiKeys.isActive,
          expiresAt: apiKeys.expiresAt,
          revokedAt: apiKeys.revokedAt,
          rotatedFromKeyId: apiKeys.rotatedFromKeyId,
          lastUsedAt: apiKeys.lastUsedAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.userId, userRow.id))
        .orderBy(desc(apiKeys.createdAt));

      res.json({
        apiKeys: rows.map((k) => ({
          ...k,
          expiresAt: k.expiresAt ? k.expiresAt.toISOString() : null,
          revokedAt: k.revokedAt ? k.revokedAt.toISOString() : null,
          lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
          createdAt: k.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to load API keys.');
    }
  });

  router.post('/api-keys', requireAuth, rl('api_key_create', 15), async (req: AuthRequest, res) => {
    const parsed = createApiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid API key name, scope, or expiration.' });
      return;
    }

    try {
      const userRow = await getOrCreateUserFromToken(req.user!);
      if (!canMintApiKeyScope(userRow.role, parsed.data.roleScope)) {
        res.status(403).json({
          error: `Forbidden: Role '${userRow.role}' cannot create API keys with '${parsed.data.roleScope}' scope.`,
        });
        return;
      }

      const rawKey = `pf_${crypto.randomBytes(24).toString('base64url')}`;
      const keyPrefix = `${rawKey.slice(0, 10)}...${rawKey.slice(-4)}`;
      const keyHash = hashApiKey(rawKey);
      const keyId = `key-${crypto.randomBytes(4).toString('hex')}`;
      const expiresAt = parsed.data.expiresInDays
        ? new Date(Date.now() + parsed.data.expiresInDays * 86_400_000)
        : null;

      const [created] = await db
        .insert(apiKeys)
        .values({
          keyId,
          userId: userRow.id,
          name: parsed.data.name,
          keyPrefix,
          keyHash,
          roleScope: parsed.data.roleScope,
          isActive: true,
          expiresAt,
        })
        .returning();

      const ctx = extractRequestContext(req);
      void recordSecurityAudit(
        {
          action: 'api_key.created',
          severity: 'info',
          outcome: 'success',
          ...ctx,
          actorUserId: userRow.id,
          actorRole: userRow.role,
          actorLabel: userRow.email,
          orgId: userRow.orgId ?? null,
          resourceType: 'api_key',
          resourceId: created.keyId,
          metadata: {
            roleScope: created.roleScope,
            keyPrefix: created.keyPrefix,
            expiresAt: expiresAt ? expiresAt.toISOString() : null,
          },
        },
        auditWriter,
      );

      res.status(201).json({
        apiKey: {
          keyId: created.keyId,
          name: created.name,
          keyPrefix: created.keyPrefix,
          roleScope: created.roleScope,
          isActive: created.isActive,
          expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
          revokedAt: null,
          rotatedFromKeyId: null,
          lastUsedAt: null,
          createdAt: created.createdAt.toISOString(),
        },
        // Returned once only — stored strictly as SHA-256 hash on the server
        secretValue: rawKey,
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to create API key.');
    }
  });

  // ATOMIC API KEY ROTATION (creates replacement key and immediately revokes old key)
  router.post(
    '/api-keys/:keyId/rotate',
    requireAuth,
    rl('api_key_create', 15),
    async (req: AuthRequest, res) => {
      try {
        const userRow = await getOrCreateUserFromToken(req.user!);
        const oldKeyId = String(req.params.keyId);

        const rotated = await db.transaction(async (tx) => {
          const [oldKey] = await tx
            .select()
            .from(apiKeys)
            .where(and(eq(apiKeys.keyId, oldKeyId), eq(apiKeys.userId, userRow.id)));
          if (!oldKey) return null;
          if (!oldKey.isActive || oldKey.revokedAt) {
            throw new Error('KEY_ALREADY_REVOKED');
          }
          if (!canMintApiKeyScope(userRow.role, oldKey.roleScope)) {
            throw new Error('SCOPE_FORBIDDEN');
          }

          const now = new Date();
          await tx
            .update(apiKeys)
            .set({ isActive: false, revokedAt: now })
            .where(eq(apiKeys.id, oldKey.id));

          const rawKey = `pf_${crypto.randomBytes(24).toString('base64url')}`;
          const keyPrefix = `${rawKey.slice(0, 10)}...${rawKey.slice(-4)}`;
          const keyHash = hashApiKey(rawKey);
          const newKeyId = `key-${crypto.randomBytes(4).toString('hex')}`;
          const expiresAt = oldKey.expiresAt
            ? new Date(Math.max(oldKey.expiresAt.getTime(), now.getTime() + 30 * 86_400_000))
            : null;

          const [created] = await tx
            .insert(apiKeys)
            .values({
              keyId: newKeyId,
              userId: userRow.id,
              name: oldKey.name,
              keyPrefix,
              keyHash,
              roleScope: oldKey.roleScope,
              isActive: true,
              expiresAt,
              rotatedFromKeyId: oldKey.keyId,
            })
            .returning();

          return { created, rawKey, oldKeyId: oldKey.keyId };
        });

        if (!rotated) {
          res.status(404).json({ error: 'API key not found.' });
          return;
        }

        const ctx = extractRequestContext(req);
        void recordSecurityAudit(
          {
            action: 'api_key.rotated',
            severity: 'info',
            outcome: 'success',
            ...ctx,
            actorUserId: userRow.id,
            actorRole: userRow.role,
            actorLabel: userRow.email,
            orgId: userRow.orgId ?? null,
            resourceType: 'api_key',
            resourceId: rotated.created.keyId,
            metadata: {
              rotatedFromKeyId: rotated.oldKeyId,
              roleScope: rotated.created.roleScope,
            },
          },
          auditWriter,
        );

        res.status(201).json({
          apiKey: {
            keyId: rotated.created.keyId,
            name: rotated.created.name,
            keyPrefix: rotated.created.keyPrefix,
            roleScope: rotated.created.roleScope,
            isActive: rotated.created.isActive,
            expiresAt: rotated.created.expiresAt ? rotated.created.expiresAt.toISOString() : null,
            revokedAt: null,
            rotatedFromKeyId: rotated.created.rotatedFromKeyId,
            lastUsedAt: null,
            createdAt: rotated.created.createdAt.toISOString(),
          },
          revokedKeyId: rotated.oldKeyId,
          secretValue: rotated.rawKey,
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'KEY_ALREADY_REVOKED') {
          res.status(409).json({ error: 'API key is already revoked and cannot be rotated.' });
          return;
        }
        if (err instanceof Error && err.message === 'SCOPE_FORBIDDEN') {
          res.status(403).json({ error: 'Forbidden: Your current role cannot rotate a key with this scope.' });
          return;
        }
        safeDbError(res, err, 'Failed to rotate API key.');
      }
    },
  );

  router.delete('/api-keys/:keyId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await getOrCreateUserFromToken(req.user!);
      const keyId = String(req.params.keyId);
      const [updated] = await db
        .update(apiKeys)
        .set({ isActive: false, revokedAt: new Date() })
        .where(and(eq(apiKeys.keyId, keyId), eq(apiKeys.userId, userRow.id)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'API key not found.' });
        return;
      }

      const ctx = extractRequestContext(req);
      void recordSecurityAudit(
        {
          action: 'api_key.revoked',
          severity: 'info',
          outcome: 'success',
          ...ctx,
          actorUserId: userRow.id,
          actorRole: userRow.role,
          actorLabel: userRow.email,
          orgId: userRow.orgId ?? null,
          resourceType: 'api_key',
          resourceId: updated.keyId,
          metadata: { keyPrefix: updated.keyPrefix },
        },
        auditWriter,
      );

      res.json({ revoked: true, keyId: updated.keyId });
    } catch (err) {
      safeDbError(res, err, 'Failed to revoke API key.');
    }
  });

  router.use(
    createInnovationRouter({
      optionalAuth,
      requireAuthOrApiKey,
      requireScope,
      resolveActor,
      signingRegistry,
      broadcast: (type, payload, meta) => {
        broadcast(type, payload, {
          isDemo: meta?.isDemo,
          ownerUserId: meta?.ownerId ?? null,
          orgId: meta?.orgId ?? null,
          executionId: meta?.executionId ?? undefined,
        });
      },
      safeDbError,
    }),
  );

  return router;
}
