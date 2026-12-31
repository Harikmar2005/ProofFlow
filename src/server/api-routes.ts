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
  toolInvocations,
  users,
  workflows,
} from '../db/schema.ts';
import {
  canMintApiKeyScope,
  createAuthHandlers,
  getOrCreateUserFromToken,
  hashApiKey,
  isTamperDemoEnabled,
  requireAuth as defaultRequireAuth,
  requireAuthOrApiKey as defaultRequireAuthOrApiKey,
  requireScope as defaultRequireScope,
  resolveActor as defaultResolveActor,
  type AuthDependencies,
  type AuthRequest,
} from '../middleware/auth.ts';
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
import { evaluateExecutionAnomalies } from './anomaly-detector.ts';
import { runLiveResearchDemo } from './demo-runner.ts';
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

const createEventSchema = z.object({
  executionId: z.string().trim().min(2).max(100),
  parentEventId: z.string().trim().nullable().optional().default(null),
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

const createApiKeySchema = z.object({
  name: z.string().trim().min(2).max(80),
  roleScope: z.enum(['ingest', 'read', 'admin']).optional().default('ingest'),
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
  skipSeed?: boolean;
}

export function createApiRouter(broadcast: WsBroadcaster, options: ApiRouterOptions = {}): Router {
  const router = Router();
  const authHandlers = options.authDeps ? createAuthHandlers(options.authDeps) : null;
  const requireAuth = authHandlers?.requireAuth ?? defaultRequireAuth;
  const requireAuthOrApiKey = authHandlers?.requireAuthOrApiKey ?? defaultRequireAuthOrApiKey;
  const requireScope = authHandlers?.requireScope ?? defaultRequireScope;
  const requireRole = authHandlers?.requireRole ?? ((roles: readonly ('admin' | 'developer' | 'auditor')[]) => requireScope(['read'], { allowedRoles: roles, requireUserSession: true }));
  const resolveActor = authHandlers?.resolveActor ?? defaultResolveActor;
  const signingRegistry = options.signingRegistry ?? getSigningKeyRegistry();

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

  // Helper to hydrate ExecutionSummary records
  async function loadExecutionSummaries(filterWorkflowDbId?: number): Promise<ExecutionSummary[]> {
    const wfRows = await db.select().from(workflows);
    const wfMap = new Map(wfRows.map((w) => [w.id, w]));

    const execQuery = filterWorkflowDbId
      ? db
          .select()
          .from(executions)
          .where(eq(executions.workflowId, filterWorkflowDbId))
          .orderBy(desc(executions.startedAt))
      : db.select().from(executions).orderBy(desc(executions.startedAt));

    const execRows = await execQuery;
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

  // OVERVIEW
  router.get('/overview', async (req, res) => {
    try {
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

      const [wfCountRow] = await db.select({ count: sql<number>`count(*)::int` }).from(workflows);
      const allSummaries = await loadExecutionSummaries();
      const anomalyRows = await db.select().from(anomalies).orderBy(desc(anomalies.detectedAt));
      const toolRows = await db.select().from(toolInvocations);
      const checkRows = await db
        .select()
        .from(integrityChecks)
        .orderBy(desc(integrityChecks.checkedAt))
        .limit(40);
      const eventRows = await db
        .select({
          executionId: executionEvents.executionId,
          agentName: executionEvents.agentName,
          durationMs: executionEvents.durationMs,
          status: executionEvents.status,
          eventTimestamp: executionEvents.eventTimestamp,
        })
        .from(executionEvents);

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

  // WORKFLOWS
  router.get('/workflows', async (_req, res) => {
    try {
      const wfRows = await db.select().from(workflows).orderBy(desc(workflows.createdAt));
      const execRows = await db.select().from(executions).orderBy(desc(executions.startedAt));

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
            isDemo: false,
          })
          .returning();

        broadcast(
          'workflow_created',
          { workflowId: created.workflowId, name: created.name },
          { ownerUserId: created.ownerId, isDemo: false },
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

  router.get('/workflows/:id', async (req, res) => {
    try {
      const idParam = String(req.params.id);
      const [wf] = await db.select().from(workflows).where(eq(workflows.workflowId, idParam));
      if (!wf) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      const wfExecutions = await loadExecutionSummaries(wf.id);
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

  // EXECUTIONS
  router.get('/executions', async (_req, res) => {
    try {
      const list = await loadExecutionSummaries();
      res.json({ executions: list });
    } catch (err) {
      safeDbError(res, err, 'Failed to load executions.');
    }
  });

  router.post(
    '/executions',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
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
        if (actor.role !== 'admin' && !wf.isDemo && wf.ownerId !== actor.userId) {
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
            prompt: parsed.data.prompt,
            status: 'running',
            integrityStatus: 'unverified',
            isDemo: false,
            triggeredBy: actor.label,
          })
          .returning();

        broadcast(
          'execution_started',
          { executionId: created.executionId, workflowId: wf.workflowId },
          { executionId: created.executionId, ownerUserId: wf.ownerId ?? actor.userId, isDemo: false },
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

  router.get('/executions/:id', async (req, res) => {
    try {
      const idParam = String(req.params.id);
      const list = await loadExecutionSummaries();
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

  // EVENTS INGESTION (API key or Firebase auth required!)
  router.post(
    '/events',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
    async (req: AuthRequest, res) => {
    const parsed = createEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid event payload.', issues: parsed.error.issues });
      return;
    }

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
      const isOwner =
        actor.role === 'admin' ||
        execRow.isDemo ||
        (wfRow?.ownerId != null && wfRow.ownerId === actor.userId) ||
        (wfRow?.ownerId == null && execRow.triggeredBy === actor.label);
      if (!isOwner) {
        res.status(403).json({
          error: 'Forbidden: You do not have permission to ingest events for this execution.',
        });
        return;
      }

      if (execRow.finalizedAt) {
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
        const prevHash = latest ? latest.eventHash : GENESIS_PREV_HASH;
        const eventId = `evt-${crypto.randomUUID().slice(0, 12)}`;
        const eventTimestamp = new Date().toISOString();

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
          inputPayload: parsed.data.inputPayload,
          outputPayload: parsed.data.outputPayload,
          metadata: parsed.data.metadata,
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
          inputPayload: parsed.data.inputPayload,
          outputPayload: parsed.data.outputPayload,
          metadata: parsed.data.metadata,
          status: parsed.data.status,
          durationMs: parsed.data.durationMs,
          eventTimestamp,
          prevHash,
          eventHash,
          hashVersion: HASH_VERSION_V2,
        });

        if (parsed.data.eventType === 'tool_call') {
          const toolName =
            typeof parsed.data.metadata.tool === 'string'
              ? parsed.data.metadata.tool
              : parsed.data.label;
          await tx.insert(toolInvocations).values({
            invocationId: `inv-${crypto.randomBytes(6).toString('hex')}`,
            executionId: execRow.id,
            eventId,
            toolName,
            callingAgent: parsed.data.agentName,
            inputMetadata: parsed.data.inputPayload,
            outputMetadata: parsed.data.outputPayload,
            durationMs: parsed.data.durationMs,
            status: parsed.data.status === 'failed' ? 'failed' : 'success',
          });
        }

        const isFinal = parsed.data.eventType === 'final_response';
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
                    typeof parsed.data.outputPayload.summary === 'string'
                      ? parsed.data.outputPayload.summary
                      : 'Completed via SDK ingestion.',
                }
              : {}),
          })
          .where(eq(executions.id, execRow.id));

        return { eventId, sequenceIndex, prevHash, eventHash, eventTimestamp };
      });

      broadcast(
        'execution_event',
        {
          executionId: execRow.executionId,
          eventId: ingested.eventId,
          sequenceIndex: ingested.sequenceIndex,
          label: parsed.data.label,
          eventHash: ingested.eventHash,
          hashVersion: HASH_VERSION_V2,
        },
        {
          executionId: execRow.executionId,
          ownerUserId: wfRow?.ownerId ?? null,
          isDemo: execRow.isDemo,
        },
      );

      res.status(201).json({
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
      safeDbError(res, err, 'Failed to ingest execution event.');
    }
  });

  // EXECUTION EVENTS LIST
  router.get('/executions/:id/events', async (req, res) => {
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

  // EXECUTION PROVENANCE GRAPH (React Flow)
  router.get('/executions/:id/graph', async (req, res) => {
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

  // CRYPTOGRAPHIC VERIFICATION
  router.post(
    '/executions/:id/verify',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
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
      const canVerify =
        actor.role === 'admin' ||
        execRow.isDemo ||
        (wfRow?.ownerId != null && wfRow.ownerId === actor.userId) ||
        (wfRow?.ownerId == null && execRow.triggeredBy === actor.label);
      if (!canVerify) {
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

      broadcast(
        'integrity_verified',
        {
          executionId: execRow.executionId,
          status: verification.status,
          checkId: saved.checkId,
        },
        {
          executionId: execRow.executionId,
          ownerUserId: wfRow?.ownerId ?? null,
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
            sql`SELECT id, execution_id, workflow_id, status, is_demo, triggered_by, finalized_at FROM executions WHERE execution_id = ${idParam} FOR UPDATE`,
          );
          const execRow = lockedResult.rows[0] as
            | {
                id: number;
                execution_id: string;
                workflow_id: number;
                status: string;
                is_demo: boolean;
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
          const allowed =
            actor.role === 'admin' ||
            execRow.is_demo ||
            (wfRow?.ownerId != null && wfRow.ownerId === actor.userId) ||
            (wfRow?.ownerId == null && execRow.triggered_by === actor.label);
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

  // DOWNLOADABLE INDEPENDENT PROOF BUNDLE
  router.get('/executions/:id/proof-bundle', async (req, res) => {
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

      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.id, execRow.workflowId));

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

  // RUN LIVE 3-AGENT DEMONSTRATION
  router.post(
    '/demo/run',
    requireAuthOrApiKey,
    requireScope(['ingest', 'admin']),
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

  // AGENTS + DEPENDENCIES
  router.get('/agents', async (_req, res) => {
    try {
      const regAgents = await db.select().from(agents);
      const events = await db
        .select()
        .from(executionEvents)
        .orderBy(asc(executionEvents.executionId), asc(executionEvents.sequenceIndex));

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

  // TOOL ACTIVITY
  router.get('/tools', async (_req, res) => {
    try {
      const invRows = await db.select().from(toolInvocations).orderBy(desc(toolInvocations.invokedAt));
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

  // INTEGRITY HISTORY
  router.get('/integrity/checks', async (_req, res) => {
    try {
      const checks = await db
        .select()
        .from(integrityChecks)
        .orderBy(desc(integrityChecks.checkedAt))
        .limit(40);
      const execRows = await db.select().from(executions);
      const execMap = new Map(execRows.map((e) => [e.id, e.executionId]));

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

  // ANOMALIES
  router.get('/anomalies', async (_req, res) => {
    try {
      const rows = await db.select().from(anomalies).orderBy(desc(anomalies.detectedAt));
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

    try {
      const userRow = await getOrCreateUserFromToken(req.user!);
      const [updated] = await db
        .update(users)
        .set({
          displayName: parsed.data.displayName ?? userRow.displayName,
          orgName: parsed.data.orgName ?? userRow.orgName,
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
          lastUsedAt: apiKeys.lastUsedAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.userId, userRow.id))
        .orderBy(desc(apiKeys.createdAt));

      res.json({
        apiKeys: rows.map((k) => ({
          ...k,
          lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
          createdAt: k.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      safeDbError(res, err, 'Failed to load API keys.');
    }
  });

  router.post('/api-keys', requireAuth, async (req: AuthRequest, res) => {
    const parsed = createApiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid API key name or scope.' });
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
        })
        .returning();

      res.status(201).json({
        apiKey: {
          keyId: created.keyId,
          name: created.name,
          keyPrefix: created.keyPrefix,
          roleScope: created.roleScope,
          isActive: created.isActive,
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

  router.delete('/api-keys/:keyId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userRow = await getOrCreateUserFromToken(req.user!);
      const keyId = String(req.params.keyId);
      const [updated] = await db
        .update(apiKeys)
        .set({ isActive: false })
        .where(and(eq(apiKeys.keyId, keyId), eq(apiKeys.userId, userRow.id)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'API key not found.' });
        return;
      }
      res.json({ revoked: true, keyId: updated.keyId });
    } catch (err) {
      safeDbError(res, err, 'Failed to revoke API key.');
    }
  });

  return router;
}
