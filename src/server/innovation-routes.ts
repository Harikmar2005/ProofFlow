import crypto from 'node:crypto';
import { Router, type RequestHandler, type Response } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  agents,
  anomalies,
  executionEvents,
  executions,
  integrityChecks,
  publicProofShares,
  workflows,
} from '../db/schema.ts';
import {
  canAccessTenantResource,
  type AuthRequest,
  type ResolvedActor,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rate-limit.ts';
import type {
  ExecutionStatus,
  ExecutionSummary,
  IncidentRecordDTO,
  IntegrityStatus,
  IrysShowcaseDTO,
  PublicProofListItemDTO,
  PublicProofSnapshotDTO,
  TrustScoreDTO,
} from '../shared/types.ts';
import { verifyExecutionChain, type StoredChainEvent } from './crypto.ts';
import { investigateExecution } from './incident-investigator.ts';
import {
  buildIrysShowcaseTrace,
  IRYS_SHOWCASE_COMPONENTS,
  IRYS_SHOWCASE_WORKFLOW_ID,
  IRYS_SWARM_ADAPTER_VERSION,
  IRYS_SWARM_REFERENCE_REPO,
} from './irys-swarm-adapter.ts';
import { computeMerkleRoot } from './merkle.ts';
import {
  buildProofPassport,
  computeProofFingerprint,
  formatPassportAuditMarkdown,
  verifyProofPassport,
} from './proof-passport.ts';
import {
  COMMITMENT_VERSION_V1,
  verifyCommitmentSignatureWithPublicKey,
  type SigningKeyRegistry,
} from './signing.ts';
import { runTamperLabScenario, TAMPER_LAB_SCENARIOS } from './tamper-demo.ts';
import { computeTrustScore } from './trust-score.ts';
import { compareExecutions } from './workflow-comparator.ts';
import {
  buildHackathonDemoExecution,
  generateDemoExecutionId,
  getDemoPublicKeyForKeyId,
  HACKATHON_DEMO_AGENTS,
  HACKATHON_DEMO_EXECUTION_PREFIX,
  HACKATHON_DEMO_WORKFLOW_ID,
  HACKATHON_DEMO_WORKFLOW_NAME,
  simulateIsolatedDemoTamper,
} from './hackathon-demo.ts';

export interface InnovationRouterDeps {
  optionalAuth: RequestHandler;
  requireAuthOrApiKey: RequestHandler;
  requireScope: (scopes: Array<'read' | 'ingest' | 'admin'>) => RequestHandler;
  resolveActor: (req: AuthRequest) => Promise<ResolvedActor | null>;
  signingRegistry: SigningKeyRegistry;
  broadcast: (type: string, payload: unknown, meta?: { isDemo?: boolean; ownerId?: number | null; orgId?: string | null; executionId?: string | null }) => void;
  safeDbError: (res: Response, err: unknown, fallback: string) => void;
}

const tamperLabRunSchema = z.object({
  scenarioId: z.enum([
    'modified_payload',
    'deleted_event',
    'reordered_events',
    'duplicate_event',
    'invalid_signature',
    'modified_timestamp',
    'recomputed_chain',
  ]),
});

const publicProofCreateSchema = z.object({
  title: z.string().trim().min(2).max(120).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

const irysRunSchema = z.object({
  topic: z.string().trim().min(4).max(300).optional(),
});

const hackathonDemoStartSchema = z.object({
  topic: z.string().trim().min(4).max(300).optional(),
});

const hackathonDemoTamperSchema = z.object({
  field: z.enum(['risk_level', 'executive_summary', 'confidence']).default('risk_level'),
});

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw < min) return fallback;
  return Math.min(Math.floor(raw), max);
}

function toStoredEvents(
  executionRef: string,
  rows: Array<typeof executionEvents.$inferSelect>,
): StoredChainEvent[] {
  return rows.map((ev) => ({
    eventId: ev.eventId,
    executionRef,
    sequenceIndex: ev.sequenceIndex,
    parentEventId: ev.parentEventId,
    agentId: ev.agentId,
    agentName: ev.agentName,
    eventType: ev.eventType,
    label: ev.label,
    inputPayload: ev.inputPayload ?? {},
    outputPayload: ev.outputPayload ?? {},
    metadata: ev.metadata ?? {},
    status: ev.status,
    durationMs: ev.durationMs,
    eventTimestamp: ev.eventTimestamp,
    prevHash: ev.prevHash,
    eventHash: ev.eventHash,
    hashVersion: ev.hashVersion,
  }));
}

function buildPublicKeyMap(registry: SigningKeyRegistry): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of registry.getPublicKeys()) {
    out[k.keyId] = k.publicKeyPem;
  }
  return out;
}

function evaluateSignatureForExecution(
  exec: typeof executions.$inferSelect,
  events: StoredChainEvent[],
  registry: SigningKeyRegistry,
): {
  checked: boolean;
  valid: boolean;
  keyTrustLevel: 'trusted_registry' | 'self_embedded' | 'untrusted' | 'unsigned';
  reason?: string;
  publicKeyPem: string | null;
} {
  if (!exec.finalizedAt || !exec.commitmentSignature || !exec.signingKeyId) {
    return { checked: false, valid: false, keyTrustLevel: 'unsigned', publicKeyPem: null };
  }
  const keyRecord = registry.getPublicKeys().find((k) => k.keyId === exec.signingKeyId);
  if (!keyRecord) {
    return {
      checked: true,
      valid: false,
      keyTrustLevel: 'untrusted',
      reason: `Signing key '${exec.signingKeyId}' is not in the trusted key registry.`,
      publicKeyPem: null,
    };
  }
  if (!exec.merkleRoot || !exec.finalEventHash || !exec.committedAt) {
    return {
      checked: false,
      valid: false,
      keyTrustLevel: 'untrusted',
      reason: 'Commitment metadata is incomplete on this execution record.',
      publicKeyPem: keyRecord.publicKeyPem,
    };
  }
  const ordered = [...events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const recomputedMerkle = ordered.length > 0 ? computeMerkleRoot(ordered.map((e) => e.eventHash)) : '';
  const recomputedTerminal = ordered.length > 0 ? ordered[ordered.length - 1].eventHash : '';

  if (recomputedMerkle !== exec.merkleRoot || recomputedTerminal !== exec.finalEventHash) {
    return {
      checked: true,
      valid: false,
      keyTrustLevel: 'trusted_registry',
      reason: 'Stored events do not match the committed Merkle root or terminal hash.',
      publicKeyPem: keyRecord.publicKeyPem,
    };
  }

  const check = verifyCommitmentSignatureWithPublicKey(
    {
      commitment_version: (exec.commitmentVersion ?? COMMITMENT_VERSION_V1) as typeof COMMITMENT_VERSION_V1,
      execution_id: exec.executionId,
      final_event_hash: exec.finalEventHash,
      event_count: ordered.length,
      merkle_root: exec.merkleRoot,
      key_id: exec.signingKeyId,
      committed_at: exec.committedAt.toISOString(),
    },
    exec.commitmentSignature,
    keyRecord.publicKeyPem,
  );

  return {
    checked: true,
    valid: check.valid,
    keyTrustLevel: check.valid ? 'trusted_registry' : 'untrusted',
    reason: check.reason ?? undefined,
    publicKeyPem: keyRecord.publicKeyPem,
  };
}

function toExecutionSummary(
  exec: typeof executions.$inferSelect,
  workflowName: string,
  workflowCode: string,
  events: StoredChainEvent[],
): ExecutionSummary {
  const uniqueAgents = Array.from(new Set(events.map((e) => e.agentName)));
  const uniqueTools = Array.from(
    new Set(
      events
        .filter((e) => e.eventType === 'tool_call' || e.eventType === 'tool_result')
        .map((e) => (typeof e.metadata?.tool === 'string' ? e.metadata.tool : e.label)),
    ),
  );
  return {
    id: exec.id,
    executionId: exec.executionId,
    workflowDbId: exec.workflowId,
    workflowId: workflowCode,
    workflowName,
    prompt: exec.prompt,
    finalResponse: exec.finalResponse,
    status: exec.status as ExecutionStatus,
    integrityStatus: exec.integrityStatus as IntegrityStatus,
    startedAt: exec.startedAt.toISOString(),
    endedAt: exec.endedAt ? exec.endedAt.toISOString() : null,
    durationMs: exec.durationMs,
    totalEvents: events.length || exec.totalEvents,
    isDemo: exec.isDemo,
    triggeredBy: exec.triggeredBy,
    agentCount: uniqueAgents.length,
    toolCount: uniqueTools.length,
    agents: uniqueAgents,
    commitmentVersion: exec.commitmentVersion,
    merkleRoot: exec.merkleRoot,
    finalEventHash: exec.finalEventHash,
    commitmentSignature: exec.commitmentSignature,
    signingKeyId: exec.signingKeyId,
    committedAt: exec.committedAt ? exec.committedAt.toISOString() : null,
    finalizedAt: exec.finalizedAt ? exec.finalizedAt.toISOString() : null,
  };
}

export function createInnovationRouter(deps: InnovationRouterDeps): Router {
  const router = Router();

  async function loadExecutionBundle(executionId: string) {
    const [execRow] = await db
      .select()
      .from(executions)
      .where(eq(executions.executionId, executionId));
    if (!execRow) return null;

    const [wfRow] = await db
      .select()
      .from(workflows)
      .where(eq(workflows.id, execRow.workflowId));
    const eventRows = await db
      .select()
      .from(executionEvents)
      .where(eq(executionEvents.executionId, execRow.id))
      .orderBy(asc(executionEvents.sequenceIndex));
    const agentRows = await db.select().from(agents);
    const anomalyRows = await db
      .select()
      .from(anomalies)
      .where(eq(anomalies.executionId, execRow.id))
      .orderBy(desc(anomalies.detectedAt));
    const [latestCheck] = await db
      .select()
      .from(integrityChecks)
      .where(eq(integrityChecks.executionId, execRow.id))
      .orderBy(desc(integrityChecks.checkedAt))
      .limit(1);

    const storedEvents = toStoredEvents(execRow.executionId, eventRows);
    const registeredAgentNames = new Set(
      agentRows.filter((a) => a.isRegistered).map((a) => a.name),
    );
    const workflowCode = wfRow?.workflowId ?? `wf-${execRow.workflowId}`;
    const workflowName = wfRow?.name ?? workflowCode;
    const chainVerification = verifyExecutionChain(execRow.executionId, storedEvents);
    const sigEval = evaluateSignatureForExecution(execRow, storedEvents, deps.signingRegistry);

    const trustScore: TrustScoreDTO = computeTrustScore({
      executionId: execRow.executionId,
      workflowId: workflowCode,
      executionStatus: execRow.status,
      chainVerification: storedEvents.length > 0 ? chainVerification : null,
      events: storedEvents,
      finalizedAt: execRow.finalizedAt,
      signingKeyId: execRow.signingKeyId,
      signatureVerification: sigEval,
      registeredAgentNames,
    });

    return {
      execRow,
      wfRow,
      workflowCode,
      workflowName,
      storedEvents,
      registeredAgentNames,
      anomalyRows,
      latestCheck,
      chainVerification,
      sigEval,
      trustScore,
    };
  }

  // 1. PROOF FLOW TRUST SCORE
  router.get('/executions/:id/trust-score', deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      const bundle = await loadExecutionBundle(String(req.params.id));
      if (!bundle) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      if (!canAccessTenantResource(actor, bundle.execRow, 'read')) {
        res.status(actor ? 403 : 401).json({ error: 'Access denied to this execution.' });
        return;
      }
      res.json({ trustScore: bundle.trustScore });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to compute execution trust score.');
    }
  });

  // 2. PROOF PASSPORT EXPORT (JSON + HUMAN-READABLE MARKDOWN REPORT)
  router.get('/executions/:id/passport', deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      const bundle = await loadExecutionBundle(String(req.params.id));
      if (!bundle) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      if (!canAccessTenantResource(actor, bundle.execRow, 'read')) {
        res.status(actor ? 403 : 401).json({ error: 'Access denied to this execution.' });
        return;
      }
      const lastStored = bundle.storedEvents[bundle.storedEvents.length - 1];
      const passport = buildProofPassport({
        executionId: bundle.execRow.executionId,
        workflowId: bundle.workflowCode,
        workflowName: bundle.workflowName,
        executionStatus: bundle.execRow.status as ExecutionStatus,
        startedAt: bundle.execRow.startedAt.toISOString(),
        endedAt: bundle.execRow.endedAt ? bundle.execRow.endedAt.toISOString() : null,
        durationMs: bundle.execRow.durationMs,
        events: bundle.storedEvents,
        registeredAgentNames: bundle.registeredAgentNames,
        merkleRoot: bundle.execRow.merkleRoot,
        finalEventHash: bundle.execRow.finalEventHash,
        commitmentVersion: bundle.execRow.commitmentVersion,
        commitmentSignature: bundle.execRow.commitmentSignature,
        signingKeyId: bundle.execRow.signingKeyId,
        committedAt: bundle.execRow.committedAt ? bundle.execRow.committedAt.toISOString() : null,
        publicKeyPem: bundle.sigEval.publicKeyPem,
        trustScore: bundle.trustScore,
        recentIntegrityCheck:
          bundle.latestCheck && lastStored
            ? {
                checkId: bundle.latestCheck.checkId,
                checkedAt: bundle.latestCheck.checkedAt.toISOString(),
                terminalHash: lastStored.eventHash,
              }
            : null,
      });

      if (req.query.download === '1') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="proofflow-passport-${bundle.execRow.executionId}.json"`,
        );
      }
      res.json(passport);
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to export Proof Passport.');
    }
  });

  router.get('/executions/:id/passport/report', deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      const bundle = await loadExecutionBundle(String(req.params.id));
      if (!bundle) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      if (!canAccessTenantResource(actor, bundle.execRow, 'read')) {
        res.status(actor ? 403 : 401).json({ error: 'Access denied to this execution.' });
        return;
      }
      const lastStored = bundle.storedEvents[bundle.storedEvents.length - 1];
      const passport = buildProofPassport({
        executionId: bundle.execRow.executionId,
        workflowId: bundle.workflowCode,
        workflowName: bundle.workflowName,
        executionStatus: bundle.execRow.status as ExecutionStatus,
        startedAt: bundle.execRow.startedAt.toISOString(),
        endedAt: bundle.execRow.endedAt ? bundle.execRow.endedAt.toISOString() : null,
        durationMs: bundle.execRow.durationMs,
        events: bundle.storedEvents,
        registeredAgentNames: bundle.registeredAgentNames,
        merkleRoot: bundle.execRow.merkleRoot,
        finalEventHash: bundle.execRow.finalEventHash,
        commitmentVersion: bundle.execRow.commitmentVersion,
        commitmentSignature: bundle.execRow.commitmentSignature,
        signingKeyId: bundle.execRow.signingKeyId,
        committedAt: bundle.execRow.committedAt ? bundle.execRow.committedAt.toISOString() : null,
        publicKeyPem: bundle.sigEval.publicKeyPem,
        trustScore: bundle.trustScore,
        recentIntegrityCheck:
          bundle.latestCheck && lastStored
            ? {
                checkId: bundle.latestCheck.checkId,
                checkedAt: bundle.latestCheck.checkedAt.toISOString(),
                terminalHash: lastStored.eventHash,
              }
            : null,
      });
      const markdown = formatPassportAuditMarkdown(passport);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="proofflow-audit-report-${bundle.execRow.executionId}.md"`,
      );
      res.send(markdown);
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to generate human-readable audit report.');
    }
  });

  const demoRateLimit = createRateLimiter();
  const limitPublicVerify = demoRateLimit({
    name: 'public_verify',
    limit: envInt('RATE_LIMIT_VERIFY', 40, 1, 600),
    windowMs: 60_000,
  });
  const limitDemoStart = demoRateLimit({
    name: 'hackathon_demo_start',
    limit: envInt('RATE_LIMIT_DEMO_START', 12, 1, 120),
    windowMs: 15 * 60_000,
  });
  const limitDemoAction = demoRateLimit({
    name: 'hackathon_demo_action',
    limit: envInt('RATE_LIMIT_DEMO_ACTION', 60, 1, 600),
    windowMs: 15 * 60_000,
  });

  // Independent Proof Passport Verification (checks internal math + server checkpoint)
  router.post('/passport/verify', limitPublicVerify, deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const raw = req.body?.passport ?? req.body;
      const executionId =
        raw && typeof raw === 'object' && typeof (raw as { executionId?: unknown }).executionId === 'string'
          ? (raw as { executionId: string }).executionId
          : null;

      let knownCheckpoint: {
        eventCount: number;
        merkleRoot: string | null;
        finalEventHash: string | null;
      } | null = null;

      if (executionId) {
        const actor = await deps.resolveActor(req);
        const [execRow] = await db
          .select()
          .from(executions)
          .where(eq(executions.executionId, executionId));
        if (execRow && canAccessTenantResource(actor, execRow, 'read')) {
          const evRows = await db
            .select()
            .from(executionEvents)
            .where(eq(executionEvents.executionId, execRow.id))
            .orderBy(asc(executionEvents.sequenceIndex));
          const last = evRows[evRows.length - 1];
          knownCheckpoint = {
            eventCount: evRows.length,
            merkleRoot:
              execRow.merkleRoot ??
              (evRows.length > 0 ? computeMerkleRoot(evRows.map((e) => e.eventHash)) : null),
            finalEventHash: execRow.finalEventHash ?? last?.eventHash ?? null,
          };
        }
      }

      const keyMap = buildPublicKeyMap(deps.signingRegistry);
      const result = verifyProofPassport(raw, {
        trustedPublicKeys: Object.keys(keyMap).length > 0 ? keyMap : undefined,
        knownCheckpoint,
      });
      res.json({ result });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to verify Proof Passport.');
    }
  });

  // 3. PUBLIC PROOF VERIFICATION (AUTHORIZED SHARE + REVOKE + PUBLIC READ)
  router.get('/public-proofs', deps.requireAuthOrApiKey, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      if (!actor) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const rows = await db
        .select()
        .from(publicProofShares)
        .orderBy(desc(publicProofShares.createdAt));

      const visible: PublicProofListItemDTO[] = rows
        .filter((r) =>
          canAccessTenantResource(
            actor,
            { isDemo: false, ownerId: r.ownerId, orgId: r.orgId },
            'read',
          ),
        )
        .map((r) => ({
          shareId: r.shareId,
          executionId: r.executionId,
          workflowId: r.workflowId,
          title: r.title,
          proofFingerprint: r.proofFingerprint,
          isRevoked: r.isRevoked,
          revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
        }));
      res.json({ shares: visible });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to list public proof links.');
    }
  });

  router.post(
    '/executions/:id/public-proof',
    deps.requireAuthOrApiKey,
    deps.requireScope(['ingest', 'admin']),
    async (req: AuthRequest, res) => {
      try {
        const actor = await deps.resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Authentication required to create a public proof link.' });
          return;
        }
        const parsed = publicProofCreateSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid public proof parameters.' });
          return;
        }
        const bundle = await loadExecutionBundle(String(req.params.id));
        if (!bundle) {
          res.status(404).json({ error: 'Execution not found.' });
          return;
        }
        if (!canAccessTenantResource(actor, bundle.execRow, 'write')) {
          res.status(403).json({ error: 'Forbidden: You cannot publish proofs for this execution.' });
          return;
        }

        const shareId = `pfp-${crypto.randomBytes(8).toString('hex')}`;
        const last = bundle.storedEvents[bundle.storedEvents.length - 1];
        const merkleRoot =
          bundle.execRow.merkleRoot ??
          (bundle.storedEvents.length > 0
            ? computeMerkleRoot(bundle.storedEvents.map((e) => e.eventHash))
            : null);
        const terminalEventHash = bundle.execRow.finalEventHash ?? last?.eventHash ?? null;
        const proofFingerprint = computeProofFingerprint({
          executionId: bundle.execRow.executionId,
          merkleRoot,
          terminalEventHash,
          eventCount: bundle.storedEvents.length,
        });
        const title = parsed.data.title ?? `${bundle.workflowName} Verification Proof`;
        const uniqueAgents = new Set(bundle.storedEvents.map((e) => e.agentName));
        const expiresAt = parsed.data.expiresInDays
          ? new Date(Date.now() + parsed.data.expiresInDays * 86_400_000)
          : null;

        // Strictly redacted public-only snapshot: NO prompts, NO tool outputs, NO user emails, NO internal metadata.
        const publicSnapshot: PublicProofSnapshotDTO = {
          shareId,
          workflowSummary: {
            workflowId: bundle.workflowCode,
            workflowName: bundle.workflowName,
            title,
          },
          verificationStatus: bundle.chainVerification.status,
          integrityStatus: bundle.execRow.integrityStatus as IntegrityStatus,
          proofFingerprint,
          recordedAt: bundle.execRow.startedAt.toISOString(),
          agentCount: uniqueAgents.size,
          eventCount: bundle.storedEvents.length,
          assuranceScore: bundle.trustScore.overallScore,
          assuranceLevel: bundle.trustScore.assuranceLevel,
          terminalEventHash,
          merkleRoot,
          signed: Boolean(bundle.execRow.commitmentSignature && bundle.execRow.signingKeyId),
          signingKeyId: bundle.execRow.signingKeyId ?? null,
          isRevoked: false,
          createdAt: new Date().toISOString(),
          privacyNotice:
            'Public verification view excludes confidential prompts, tool inputs/outputs, user identities, and internal metadata.',
        };

        await db.insert(publicProofShares).values({
          shareId,
          executionId: bundle.execRow.executionId,
          workflowId: bundle.workflowCode,
          ownerId: actor.userId ?? bundle.execRow.ownerId ?? null,
          orgId: actor.orgId ?? bundle.execRow.orgId ?? null,
          title,
          proofFingerprint,
          snapshot: publicSnapshot as unknown as Record<string, unknown>,
          isRevoked: false,
          expiresAt,
        });

        res.status(201).json({
          share: {
            shareId,
            executionId: bundle.execRow.executionId,
            workflowId: bundle.workflowCode,
            title,
            proofFingerprint,
            isRevoked: false,
            revokedAt: null,
            createdAt: publicSnapshot.createdAt,
            expiresAt: expiresAt ? expiresAt.toISOString() : null,
          },
          publicProof: publicSnapshot,
        });
      } catch (err) {
        deps.safeDbError(res, err, 'Failed to create public proof verification link.');
      }
    },
  );

  router.post(
    '/public-proofs/:shareId/revoke',
    deps.requireAuthOrApiKey,
    async (req: AuthRequest, res) => {
      try {
        const actor = await deps.resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const shareId = String(req.params.shareId);
        const [existing] = await db
          .select()
          .from(publicProofShares)
          .where(eq(publicProofShares.shareId, shareId));
        if (!existing) {
          res.status(404).json({ error: 'Public proof link not found.' });
          return;
        }
        if (
          !canAccessTenantResource(
            actor,
            { isDemo: false, ownerId: existing.ownerId, orgId: existing.orgId },
            'write',
          )
        ) {
          res.status(403).json({ error: 'Forbidden: You cannot revoke this public proof link.' });
          return;
        }
        const now = new Date();
        await db
          .update(publicProofShares)
          .set({ isRevoked: true, revokedAt: now })
          .where(eq(publicProofShares.shareId, shareId));
        res.json({ revoked: true, shareId, revokedAt: now.toISOString() });
      } catch (err) {
        deps.safeDbError(res, err, 'Failed to revoke public proof link.');
      }
    },
  );

  // Intentionally public read-only verification view (serves ONLY the pre-sanitized snapshot)
  router.get('/public/proof/:shareId', async (req, res) => {
    try {
      const shareId = String(req.params.shareId);
      const [row] = await db
        .select()
        .from(publicProofShares)
        .where(eq(publicProofShares.shareId, shareId));
      if (!row) {
        res.status(404).json({ error: 'Public proof verification record not found.' });
        return;
      }
      if (row.isRevoked) {
        res.status(410).json({
          error: 'This public proof verification link has been revoked by its owner.',
          isRevoked: true,
        });
        return;
      }
      if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
        res.status(410).json({ error: 'This public proof verification link has expired.' });
        return;
      }
      const snapshot = row.snapshot as unknown as PublicProofSnapshotDTO;
      res.json({ publicProof: { ...snapshot, isRevoked: false } });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to load public proof verification.');
    }
  });

  // 4. AI INCIDENT INVESTIGATION CENTER
  router.get('/investigations', deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      const allExecs = await db
        .select()
        .from(executions)
        .orderBy(desc(executions.startedAt))
        .limit(40);
      const visibleExecs = allExecs.filter((e) => canAccessTenantResource(actor, e, 'read'));

      // Compute median duration per workflow for abnormal duration heuristic
      const durationsByWf = new Map<number, number[]>();
      for (const e of visibleExecs) {
        if (e.durationMs > 0) {
          const list = durationsByWf.get(e.workflowId) ?? [];
          list.push(e.durationMs);
          durationsByWf.set(e.workflowId, list);
        }
      }
      const medianByWf = new Map<number, number>();
      for (const [wfId, list] of durationsByWf.entries()) {
        if (list.length >= 2) {
          const sorted = [...list].sort((a, b) => a - b);
          medianByWf.set(wfId, sorted[Math.floor(sorted.length / 2)]);
        }
      }

      const incidents: IncidentRecordDTO[] = [];
      for (const exec of visibleExecs) {
        const bundle = await loadExecutionBundle(exec.executionId);
        if (!bundle) continue;
        const sigIssue =
          bundle.sigEval.checked && !bundle.sigEval.valid
            ? (bundle.sigEval.reason ?? 'Ed25519 signature verification failed.')
            : null;
        const found = investigateExecution({
          executionId: bundle.execRow.executionId,
          workflowId: bundle.workflowCode,
          workflowName: bundle.workflowName,
          executionStatus: bundle.execRow.status,
          durationMs: bundle.execRow.durationMs,
          medianWorkflowDurationMs: medianByWf.get(exec.workflowId) ?? null,
          events: bundle.storedEvents,
          chainVerification: bundle.chainVerification,
          signatureIssue: sigIssue,
          anomalies: bundle.anomalyRows.map((a) => ({
            alertId: a.alertId,
            anomalyType: a.anomalyType,
            severity: a.severity,
            description: a.description,
            detectionReason: a.detectionReason,
            eventId: a.eventId,
            detectedAt: a.detectedAt.toISOString(),
          })),
          registeredAgentNames: bundle.registeredAgentNames,
        });
        incidents.push(...found);
      }

      const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
      incidents.sort((a, b) => {
        if (a.category !== b.category) return a.category === 'cryptographic' ? -1 : 1;
        return severityOrder[a.severity] - severityOrder[b.severity];
      });

      res.json({
        incidents,
        summary: {
          total: incidents.length,
          cryptographic: incidents.filter((i) => i.category === 'cryptographic').length,
          heuristic: incidents.filter((i) => i.category === 'heuristic').length,
          critical: incidents.filter((i) => i.severity === 'critical').length,
        },
      });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to run incident investigations.');
    }
  });

  router.get('/executions/:id/investigate', deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      const bundle = await loadExecutionBundle(String(req.params.id));
      if (!bundle) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      if (!canAccessTenantResource(actor, bundle.execRow, 'read')) {
        res.status(actor ? 403 : 401).json({ error: 'Access denied to this execution.' });
        return;
      }
      const sigIssue =
        bundle.sigEval.checked && !bundle.sigEval.valid
          ? (bundle.sigEval.reason ?? 'Ed25519 signature verification failed.')
          : null;
      const incidents = investigateExecution({
        executionId: bundle.execRow.executionId,
        workflowId: bundle.workflowCode,
        workflowName: bundle.workflowName,
        executionStatus: bundle.execRow.status,
        durationMs: bundle.execRow.durationMs,
        medianWorkflowDurationMs: null,
        events: bundle.storedEvents,
        chainVerification: bundle.chainVerification,
        signatureIssue: sigIssue,
        anomalies: bundle.anomalyRows.map((a) => ({
          alertId: a.alertId,
          anomalyType: a.anomalyType,
          severity: a.severity,
          description: a.description,
          detectionReason: a.detectionReason,
          eventId: a.eventId,
          detectedAt: a.detectedAt.toISOString(),
        })),
        registeredAgentNames: bundle.registeredAgentNames,
      });
      res.json({ executionId: bundle.execRow.executionId, incidents });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to investigate execution.');
    }
  });

  // 5. WORKFLOW COMPARISON ENGINE
  router.get('/compare', deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      const leftId = typeof req.query.leftId === 'string' ? req.query.leftId.trim() : '';
      const rightId = typeof req.query.rightId === 'string' ? req.query.rightId.trim() : '';
      if (!leftId || !rightId) {
        res.status(400).json({ error: 'Both leftId and rightId query parameters are required.' });
        return;
      }

      const [leftBundle, rightBundle] = await Promise.all([
        loadExecutionBundle(leftId),
        loadExecutionBundle(rightId),
      ]);
      if (!leftBundle || !rightBundle) {
        res.status(404).json({ error: 'One or both executions were not found.' });
        return;
      }
      if (
        !canAccessTenantResource(actor, leftBundle.execRow, 'read') ||
        !canAccessTenantResource(actor, rightBundle.execRow, 'read')
      ) {
        res.status(actor ? 403 : 401).json({ error: 'Access denied to one or both executions.' });
        return;
      }

      const comparison = compareExecutions({
        leftExecution: toExecutionSummary(
          leftBundle.execRow,
          leftBundle.workflowName,
          leftBundle.workflowCode,
          leftBundle.storedEvents,
        ),
        rightExecution: toExecutionSummary(
          rightBundle.execRow,
          rightBundle.workflowName,
          rightBundle.workflowCode,
          rightBundle.storedEvents,
        ),
        leftEvents: leftBundle.storedEvents,
        rightEvents: rightBundle.storedEvents,
        leftTrustScore: leftBundle.trustScore,
        rightTrustScore: rightBundle.trustScore,
      });

      res.json({ comparison });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to compare executions.');
    }
  });

  // 6. ADVANCED TAMPER DETECTION PLAYGROUND (100% ISOLATED, NEVER MUTATES DB)
  router.get('/tamper-lab/scenarios', (_req, res) => {
    res.json({ scenarios: TAMPER_LAB_SCENARIOS });
  });

  let activeDemoStarts = 0;
  const maxConcurrentDemoStarts = envInt('MAX_CONCURRENT_DEMO_STARTS', 4, 1, 20);
  const maxActiveDemoExecutions = envInt('MAX_ACTIVE_DEMO_EXECUTIONS', 25, 5, 200);
  const demoTtlHours = envInt('DEMO_EXECUTION_TTL_HOURS', 24, 1, 168);

  async function pruneExpiredHackathonDemoRuns(): Promise<void> {
    const cutoff = new Date(Date.now() - demoTtlHours * 3600 * 1000);
    const demoRows = await db
      .select({
        id: executions.id,
        executionId: executions.executionId,
        startedAt: executions.startedAt,
      })
      .from(executions)
      .where(and(eq(executions.isDemo, true), eq(executions.triggeredBy, 'hackathon-demo')))
      .orderBy(desc(executions.startedAt));

    const toDelete = demoRows.filter(
      (row, idx) =>
        row.executionId.startsWith(HACKATHON_DEMO_EXECUTION_PREFIX) &&
        (row.startedAt < cutoff || idx >= maxActiveDemoExecutions - 1),
    );

    for (const row of toDelete) {
      await db.delete(executionEvents).where(eq(executionEvents.executionId, row.id));
      await db.delete(integrityChecks).where(eq(integrityChecks.executionId, row.id));
      await db.delete(executions).where(eq(executions.id, row.id));
    }
  }

  router.post('/tamper-lab/run', limitPublicVerify, async (req, res) => {
    const parsed = tamperLabRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tamper lab scenarioId.' });
      return;
    }
    try {
      const result = await runTamperLabScenario(parsed.data.scenarioId);
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to run scenario.' });
    }
  });

  // 7. IRYS STATEFUL SWARMS SHOWCASE (LOCAL BLACKBOARD ADAPTER — HONESTLY LABELED)
  router.get('/irys/showcase', deps.optionalAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await deps.resolveActor(req);
      const [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.workflowId, IRYS_SHOWCASE_WORKFLOW_ID));
      let latestExecutionId: string | null = null;
      if (wfRow) {
        const execRows = await db
          .select()
          .from(executions)
          .where(eq(executions.workflowId, wfRow.id))
          .orderBy(desc(executions.startedAt))
          .limit(5);
        const visible = execRows.find((e) => canAccessTenantResource(actor, e, 'read'));
        latestExecutionId = visible?.executionId ?? null;
      }
      const showcase: IrysShowcaseDTO = {
        adapterVersion: IRYS_SWARM_ADAPTER_VERSION,
        referenceRepo: IRYS_SWARM_REFERENCE_REPO,
        mode: 'local_adapter',
        liveIrysNetworkConnected: false,
        notice:
          'Upstream dl1683/irys-stateful-swarms is a research repository without a published npm or PyPI SDK. This showcase uses the verified local irys-blackboard-adapter-v1 to record typed blackboard transitions and agent handoffs into real SHA-256 hash-chained ProofFlow events.',
        latestExecutionId,
        workflowId: IRYS_SHOWCASE_WORKFLOW_ID,
        components: IRYS_SHOWCASE_COMPONENTS,
      };
      res.json({ showcase });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to load Irys showcase metadata.');
    }
  });

  router.post(
    '/irys/showcase/run',
    deps.requireAuthOrApiKey,
    deps.requireScope(['ingest', 'admin']),
    async (req: AuthRequest, res) => {
      try {
        const actor = await deps.resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Authentication required to run the Irys showcase.' });
          return;
        }
        const parsed = irysRunSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid topic input.' });
          return;
        }

        // Ensure showcase workflow exists
        let [wfRow] = await db
          .select()
          .from(workflows)
          .where(eq(workflows.workflowId, IRYS_SHOWCASE_WORKFLOW_ID));
        if (!wfRow) {
          const [insertedWf] = await db
            .insert(workflows)
            .values({
              workflowId: IRYS_SHOWCASE_WORKFLOW_ID,
              name: 'Irys Stateful Swarm Showcase',
              description:
                'Local blackboard adapter showcase recording Research -> Analysis -> Report Generation -> Verification transitions (no live hosted Irys network connection).',
              status: 'active',
              isDemo: true,
              tags: ['irys-adapter', 'blackboard', 'demo', 'local-fallback'],
            })
            .returning();
          wfRow = insertedWf;
        }

        // Ensure the 4 showcase agents exist in the registry so identity score evaluates fairly
        const agentDefs = [
          {
            agentId: 'agent-irys-research',
            name: 'Research Agent',
            agentType: 'researcher',
            description: 'Gathers source evidence onto the shared blackboard.',
          },
          {
            agentId: 'agent-irys-analysis',
            name: 'Analysis Agent',
            agentType: 'analyst',
            description: 'Evaluates blackboard evidence and identifies gaps.',
          },
          {
            agentId: 'agent-irys-report',
            name: 'Report Generation Agent',
            agentType: 'synthesizer',
            description: 'Synthesizes findings across agent handoffs.',
          },
          {
            agentId: 'agent-irys-verifier',
            name: 'Verification Component',
            agentType: 'verifier',
            description: 'Verifies canonical pf-ev-v2 chain linkage.',
          },
        ];
        for (const a of agentDefs) {
          await db
            .insert(agents)
            .values({ ...a, isRegistered: true, isDemo: true })
            .onConflictDoNothing();
        }

        const executionId = `exec-irys-${crypto.randomBytes(4).toString('hex')}`;
        const trace = buildIrysShowcaseTrace(executionId, parsed.data.topic);
        const totalDurationMs = trace.events.reduce((acc, e) => acc + (e.durationMs ?? 0), 0);
        const lastEvent = trace.events[trace.events.length - 1];
        const merkleRoot = computeMerkleRoot(trace.events.map((e) => e.eventHash));

        const [execRow] = await db
          .insert(executions)
          .values({
            executionId,
            workflowId: wfRow.id,
            prompt:
              parsed.data.topic ??
              'Evaluate cryptographic auditability requirements for regulated multi-agent AI workflows',
            finalResponse:
              'Completed local Irys blackboard adapter trace (Research -> Analysis -> Report Generation -> Verification). Live hosted Irys network anchoring is not connected.',
            status: 'success',
            integrityStatus: trace.verification.status,
            startedAt: new Date(trace.events[0].eventTimestamp),
            endedAt: new Date(lastEvent.eventTimestamp),
            durationMs: totalDurationMs,
            totalEvents: trace.events.length,
            isDemo: true,
            ownerId: actor.userId ?? null,
            orgId: actor.orgId ?? null,
            triggeredBy: actor.label,
            merkleRoot,
            finalEventHash: lastEvent.eventHash,
          })
          .returning();

        await db.insert(executionEvents).values(
          trace.events.map((ev) => ({
            eventId: ev.eventId,
            executionId: execRow.id,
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
            hashVersion: ev.hashVersion,
            isTamperedDemo: false,
          })),
        );

        await db.insert(integrityChecks).values({
          checkId: `chk-irys-${crypto.randomBytes(4).toString('hex')}`,
          executionId: execRow.id,
          status: trace.verification.status,
          totalEventsChecked: trace.verification.totalEventsChecked,
          validEventsCount: trace.verification.validEventsCount,
          firstBrokenEventId: trace.verification.firstBrokenEventId,
          affectedEventIds: trace.verification.affectedEventIds,
          details: trace.verification.details,
          summary: trace.verification.summary,
          checkedBy: 'irys-blackboard-adapter-v1',
        });

        deps.broadcast(
          'execution_completed',
          { executionId, workflowId: IRYS_SHOWCASE_WORKFLOW_ID, isDemo: true },
          { isDemo: true, ownerId: execRow.ownerId, orgId: execRow.orgId, executionId },
        );

        res.status(201).json({
          executionId,
          workflowId: IRYS_SHOWCASE_WORKFLOW_ID,
          adapterVersion: IRYS_SWARM_ADAPTER_VERSION,
          mode: 'local_adapter',
          liveIrysNetworkConnected: false,
          eventCount: trace.events.length,
          merkleRoot,
          verification: trace.verification,
        });
      } catch (err) {
        deps.safeDbError(res, err, 'Failed to run Irys showcase.');
      }
    },
  );

  // 8. INTERACTIVE 3-MINUTE HACKATHON DEMO MODE (STRICTLY ISOLATED isDemo: true)
  async function loadIsolatedDemoRow(rawId: string) {
    if (!rawId || !rawId.startsWith(HACKATHON_DEMO_EXECUTION_PREFIX)) return null;
    const [execRow] = await db
      .select()
      .from(executions)
      .where(eq(executions.executionId, rawId));
    if (!execRow || !execRow.isDemo) return null;
    const [wfRow] = await db
      .select()
      .from(workflows)
      .where(eq(workflows.id, execRow.workflowId));
    const eventRows = await db
      .select()
      .from(executionEvents)
      .where(eq(executionEvents.executionId, execRow.id))
      .orderBy(asc(executionEvents.sequenceIndex));
    const agentRows = await db.select().from(agents);
    const [latestCheck] = await db
      .select()
      .from(integrityChecks)
      .where(eq(integrityChecks.executionId, execRow.id))
      .orderBy(desc(integrityChecks.checkedAt))
      .limit(1);

    const storedEvents = toStoredEvents(execRow.executionId, eventRows);
    const registeredAgentNames = new Set(
      agentRows.filter((a) => a.isRegistered).map((a) => a.name),
    );
    const keyInfo = getDemoPublicKeyForKeyId(execRow.signingKeyId, deps.signingRegistry);
    const chainVerification = verifyExecutionChain(execRow.executionId, storedEvents);

    let sigValid = false;
    let sigReason: string | undefined;
    if (
      execRow.commitmentSignature &&
      execRow.signingKeyId &&
      execRow.merkleRoot &&
      execRow.finalEventHash &&
      execRow.committedAt &&
      keyInfo.publicKeyPem
    ) {
      const check = verifyCommitmentSignatureWithPublicKey(
        {
          commitment_version: (execRow.commitmentVersion ?? COMMITMENT_VERSION_V1) as typeof COMMITMENT_VERSION_V1,
          execution_id: execRow.executionId,
          final_event_hash: execRow.finalEventHash,
          event_count: storedEvents.length,
          merkle_root: execRow.merkleRoot,
          key_id: execRow.signingKeyId,
          committed_at: execRow.committedAt.toISOString(),
        },
        execRow.commitmentSignature,
        keyInfo.publicKeyPem,
      );
      sigValid = check.valid;
      sigReason = check.reason ?? undefined;
    }

    const trustScore = computeTrustScore({
      executionId: execRow.executionId,
      workflowId: wfRow?.workflowId ?? HACKATHON_DEMO_WORKFLOW_ID,
      executionStatus: execRow.status,
      chainVerification: storedEvents.length > 0 ? chainVerification : null,
      events: storedEvents,
      finalizedAt: execRow.finalizedAt,
      signingKeyId: execRow.signingKeyId,
      signatureVerification: {
        checked: Boolean(execRow.commitmentSignature && keyInfo.publicKeyPem),
        valid: sigValid,
        keyTrustLevel:
          keyInfo.keyTrust === 'trusted_registry'
            ? sigValid
              ? 'trusted_registry'
              : 'untrusted'
            : keyInfo.keyTrust === 'ephemeral_demo_key'
              ? sigValid
                ? 'self_embedded'
                : 'untrusted'
              : 'unsigned',
        reason: sigReason,
      },
      registeredAgentNames,
    });

    const lastStored = storedEvents[storedEvents.length - 1];
    const passport = buildProofPassport({
      executionId: execRow.executionId,
      workflowId: wfRow?.workflowId ?? HACKATHON_DEMO_WORKFLOW_ID,
      workflowName: wfRow?.name ?? HACKATHON_DEMO_WORKFLOW_NAME,
      executionStatus: execRow.status as ExecutionStatus,
      startedAt: execRow.startedAt.toISOString(),
      endedAt: execRow.endedAt ? execRow.endedAt.toISOString() : null,
      durationMs: execRow.durationMs,
      events: storedEvents,
      registeredAgentNames,
      merkleRoot: execRow.merkleRoot,
      finalEventHash: execRow.finalEventHash,
      commitmentVersion: execRow.commitmentVersion,
      commitmentSignature: execRow.commitmentSignature,
      signingKeyId: execRow.signingKeyId,
      committedAt: execRow.committedAt ? execRow.committedAt.toISOString() : null,
      publicKeyPem: keyInfo.publicKeyPem,
      trustScore,
      recentIntegrityCheck:
        latestCheck && lastStored
          ? {
              checkId: latestCheck.checkId,
              checkedAt: latestCheck.checkedAt.toISOString(),
              terminalHash: lastStored.eventHash,
            }
          : null,
    });

    return {
      execRow,
      wfRow,
      storedEvents,
      registeredAgentNames,
      keyInfo,
      chainVerification,
      sigValid,
      sigReason,
      trustScore,
      passport,
      latestCheck,
    };
  }

  // Starts an isolated Enterprise AI Research and Risk Analysis demo run
  // (deterministic local blackboard adapter; real SHA-256 + Merkle + Ed25519).
  router.post('/hackathon-demo/start', limitDemoStart, async (req, res) => {
    if (activeDemoStarts >= maxConcurrentDemoStarts) {
      res.status(429).json({
        error: 'Too many concurrent demo launches. Please wait a moment and retry.',
      });
      return;
    }
    activeDemoStarts += 1;
    try {
      const parsed = hackathonDemoStartSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid demonstration topic input.' });
        return;
      }

      // Safely prune only expired/overflow exec-hdemo-* rows (never user/production rows)
      await pruneExpiredHackathonDemoRuns().catch(() => {});

      let [wfRow] = await db
        .select()
        .from(workflows)
        .where(eq(workflows.workflowId, HACKATHON_DEMO_WORKFLOW_ID));
      if (!wfRow) {
        const [insertedWf] = await db
          .insert(workflows)
          .values({
            workflowId: HACKATHON_DEMO_WORKFLOW_ID,
            name: HACKATHON_DEMO_WORKFLOW_NAME,
            description:
              'Isolated 3-minute hackathon demonstration workflow: Research Agent -> Analysis Agent -> Report Generation Agent -> ProofFlow Verification Engine (local blackboard adapter).',
            status: 'active',
            isDemo: true,
            tags: ['hackathon-demo', 'irys-adapter', 'isolated-demo'],
          })
          .returning();
        wfRow = insertedWf;
      }

      for (const a of HACKATHON_DEMO_AGENTS) {
        await db
          .insert(agents)
          .values({ ...a, isRegistered: true, isDemo: true })
          .onConflictDoNothing();
      }

      const executionId = generateDemoExecutionId();
      const trace = await buildHackathonDemoExecution(
        executionId,
        deps.signingRegistry,
        parsed.data.topic,
      );

      deps.broadcast(
        'execution_started',
        { executionId, workflowId: trace.workflowId, isDemo: true },
        { isDemo: true, executionId },
      );

      const [execRow] = await db
        .insert(executions)
        .values({
          executionId,
          workflowId: wfRow.id,
          prompt: trace.prompt,
          finalResponse: trace.finalResponse,
          status: 'success',
          integrityStatus: trace.verification.status,
          startedAt: new Date(trace.startedAt),
          endedAt: new Date(trace.endedAt),
          durationMs: trace.durationMs,
          totalEvents: trace.events.length,
          isDemo: true,
          triggeredBy: 'hackathon-demo',
          commitmentVersion: trace.commitment.commitment_version,
          merkleRoot: trace.merkleRoot,
          finalEventHash: trace.finalEventHash,
          commitmentSignature: trace.commitmentSignature,
          signingKeyId: trace.signingKeyId,
          committedAt: new Date(trace.commitment.committed_at),
          finalizedAt: new Date(trace.endedAt),
        })
        .returning();

      await db.insert(executionEvents).values(
        trace.events.map((ev) => ({
          eventId: ev.eventId,
          executionId: execRow.id,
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
          hashVersion: ev.hashVersion,
          isTamperedDemo: false,
        })),
      );

      const checkId = `chk-hdemo-${crypto.randomBytes(4).toString('hex')}`;
      await db.insert(integrityChecks).values({
        checkId,
        executionId: execRow.id,
        status: trace.verification.status,
        totalEventsChecked: trace.verification.totalEventsChecked,
        validEventsCount: trace.verification.validEventsCount,
        firstBrokenEventId: trace.verification.firstBrokenEventId,
        affectedEventIds: trace.verification.affectedEventIds,
        details: trace.verification.details,
        summary: trace.verification.summary,
        checkedBy: 'hackathon-demo-verifier',
      });

      deps.broadcast(
        'execution_completed',
        { executionId, workflowId: trace.workflowId, isDemo: true },
        { isDemo: true, executionId },
      );

      const loaded = await loadIsolatedDemoRow(executionId);
      res.status(201).json({
        executionId,
        workflowId: trace.workflowId,
        workflowName: trace.workflowName,
        prompt: trace.prompt,
        startedAt: trace.startedAt,
        endedAt: trace.endedAt,
        durationMs: trace.durationMs,
        events: trace.events,
        merkleRoot: trace.merkleRoot,
        finalEventHash: trace.finalEventHash,
        signingKeyId: trace.signingKeyId,
        signingKeyTrust: trace.signingKeyTrust,
        signatureValid: trace.signatureValid,
        verification: trace.verification,
        trustScore: loaded?.trustScore ?? null,
        passport: loaded?.passport ?? null,
        checkpoint: {
          checkId,
          recordedAt: new Date().toISOString(),
          merkleRoot: trace.merkleRoot,
          finalEventHash: trace.finalEventHash,
        },
        irysIntegration: trace.irysIntegration,
      });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to start hackathon demonstration workflow.');
    } finally {
      activeDemoStarts = Math.max(0, activeDemoStarts - 1);
    }
  });

  // Read isolated demo state (supports polling fallback when WS is unavailable)
  router.get('/hackathon-demo/:executionId/state', async (req, res) => {
    try {
      const loaded = await loadIsolatedDemoRow(String(req.params.executionId));
      if (!loaded) {
        res.status(404).json({ error: 'Demo execution not found.' });
        return;
      }
      res.json({
        executionId: loaded.execRow.executionId,
        workflowId: loaded.wfRow?.workflowId ?? HACKATHON_DEMO_WORKFLOW_ID,
        workflowName: loaded.wfRow?.name ?? HACKATHON_DEMO_WORKFLOW_NAME,
        status: loaded.execRow.status,
        integrityStatus: loaded.execRow.integrityStatus,
        startedAt: loaded.execRow.startedAt.toISOString(),
        endedAt: loaded.execRow.endedAt ? loaded.execRow.endedAt.toISOString() : null,
        durationMs: loaded.execRow.durationMs,
        events: loaded.storedEvents,
        merkleRoot: loaded.execRow.merkleRoot,
        finalEventHash: loaded.execRow.finalEventHash,
        signingKeyId: loaded.execRow.signingKeyId,
        signingKeyTrust: loaded.keyInfo.keyTrust,
        signatureValid: loaded.sigValid,
        verification: loaded.chainVerification,
        trustScore: loaded.trustScore,
        passport: loaded.passport,
      });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to load demo execution state.');
    }
  });

  // Simulate isolated record tampering on an in-memory clone (NEVER mutates DB!)
  router.post('/hackathon-demo/:executionId/tamper', limitDemoAction, async (req, res) => {
    try {
      const parsed = hackathonDemoTamperSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid tamper field selection.' });
        return;
      }
      const loaded = await loadIsolatedDemoRow(String(req.params.executionId));
      if (!loaded) {
        res.status(404).json({ error: 'Demo execution not found.' });
        return;
      }
      const result = simulateIsolatedDemoTamper({
        executionId: loaded.execRow.executionId,
        workflowId: loaded.wfRow?.workflowId ?? HACKATHON_DEMO_WORKFLOW_ID,
        workflowName: loaded.wfRow?.name ?? HACKATHON_DEMO_WORKFLOW_NAME,
        executionStatus: loaded.execRow.status,
        durationMs: loaded.execRow.durationMs,
        originalEvents: loaded.storedEvents,
        field: parsed.data.field,
        committedMerkleRoot: loaded.execRow.merkleRoot,
        committedFinalEventHash: loaded.execRow.finalEventHash,
        committedSignature: loaded.execRow.commitmentSignature,
        committedKeyId: loaded.execRow.signingKeyId,
        committedAt: loaded.execRow.committedAt ? loaded.execRow.committedAt.toISOString() : null,
        publicKeyPem: loaded.keyInfo.publicKeyPem,
        registeredAgentNames: loaded.registeredAgentNames,
      });
      res.json({ result });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to simulate isolated tampering.');
    }
  });

  // Independent verification of the Proof Passport against trusted server checkpoint
  router.post('/hackathon-demo/:executionId/verify-passport', limitDemoAction, async (req, res) => {
    try {
      const loaded = await loadIsolatedDemoRow(String(req.params.executionId));
      if (!loaded) {
        res.status(404).json({ error: 'Demo execution not found.' });
        return;
      }
      const rawPassport = req.body?.passport ?? loaded.passport;
      const keyMap = buildPublicKeyMap(deps.signingRegistry);
      // Only treat keys from the configured server registry as trusted_registry;
      // ephemeral demo keys must verify honestly as self_embedded rather than falsely claiming registry trust.
      if (
        loaded.keyInfo.keyTrust === 'trusted_registry' &&
        loaded.execRow.signingKeyId &&
        loaded.keyInfo.publicKeyPem
      ) {
        keyMap[loaded.execRow.signingKeyId] = loaded.keyInfo.publicKeyPem;
      }
      const last = loaded.storedEvents[loaded.storedEvents.length - 1];
      const result = verifyProofPassport(rawPassport, {
        trustedPublicKeys:
          loaded.keyInfo.keyTrust === 'trusted_registry' && Object.keys(keyMap).length > 0
            ? keyMap
            : undefined,
        knownCheckpoint: {
          eventCount: loaded.storedEvents.length,
          merkleRoot:
            loaded.execRow.merkleRoot ??
            (loaded.storedEvents.length > 0
              ? computeMerkleRoot(loaded.storedEvents.map((e) => e.eventHash))
              : null),
          finalEventHash: loaded.execRow.finalEventHash ?? last?.eventHash ?? null,
        },
      });
      res.json({
        result,
        signingKeyTrust: loaded.keyInfo.keyTrust,
      });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to verify demo Proof Passport.');
    }
  });

  // Export human-readable Markdown audit report for an isolated demo execution
  router.get('/hackathon-demo/:executionId/passport/report', async (req, res) => {
    try {
      const loaded = await loadIsolatedDemoRow(String(req.params.executionId));
      if (!loaded) {
        res.status(404).json({ error: 'Demo execution not found.' });
        return;
      }
      const markdown = formatPassportAuditMarkdown(loaded.passport);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="proofflow-audit-report-${loaded.execRow.executionId}.md"`,
      );
      res.send(markdown);
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to export demo audit report.');
    }
  });

  // Safe isolated demo reset: strictly deletes ONLY the single exec-hdemo-* isDemo row
  router.post('/hackathon-demo/:executionId/reset', limitDemoAction, async (req, res) => {
    try {
      const executionId = String(req.params.executionId);
      if (!executionId.startsWith(HACKATHON_DEMO_EXECUTION_PREFIX)) {
        res.status(400).json({ error: 'Only isolated hackathon demo executions can be reset.' });
        return;
      }
      const [execRow] = await db
        .select()
        .from(executions)
        .where(eq(executions.executionId, executionId));
      if (!execRow) {
        res.json({ deleted: false, executionId });
        return;
      }
      if (!execRow.isDemo) {
        res.status(403).json({ error: 'Forbidden: cannot delete non-demo execution records.' });
        return;
      }
      await db.delete(executionEvents).where(eq(executionEvents.executionId, execRow.id));
      await db.delete(integrityChecks).where(eq(integrityChecks.executionId, execRow.id));
      await db.delete(executions).where(eq(executions.id, execRow.id));
      res.json({ deleted: true, executionId });
    } catch (err) {
      deps.safeDbError(res, err, 'Failed to reset demo execution.');
    }
  });

  return router;
}
