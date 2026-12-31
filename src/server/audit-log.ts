import crypto from 'node:crypto';
import type { Request } from 'express';
import { db } from '../db/index.ts';
import { securityAuditLogs } from '../db/schema.ts';
import { redactSensitiveData } from './redact.ts';

export type SecurityAuditSeverity = 'info' | 'warning' | 'high' | 'critical';
export type SecurityAuditOutcome = 'success' | 'denied' | 'failure';

export interface SecurityAuditInput {
  action: string;
  severity?: SecurityAuditSeverity;
  outcome: SecurityAuditOutcome;
  requestId?: string | null;
  actorUserId?: number | null;
  actorKeyId?: string | null;
  actorRole?: string | null;
  actorLabel?: string | null;
  orgId?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

export type SecurityAuditWriter = (entry: SecurityAuditInput) => Promise<void>;

function safeTruncate(raw: string | null | undefined, maxLen: number): string | null {
  if (!raw || typeof raw !== 'string') return null;
  return raw.length > maxLen ? raw.slice(0, maxLen) : raw;
}

export function extractRequestContext(req: Request): {
  requestId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
} {
  const reqIdHeader = req.headers['x-request-id'];
  const requestId =
    typeof reqIdHeader === 'string'
      ? safeTruncate(reqIdHeader.trim(), 120)
      : (req as Request & { requestId?: string }).requestId ?? null;
  const ipAddress = safeTruncate(req.ip || req.socket?.remoteAddress || null, 100);
  const ua = req.headers['user-agent'];
  const userAgent = typeof ua === 'string' ? safeTruncate(ua.trim(), 240) : null;
  return { requestId, ipAddress, userAgent };
}

/**
 * Redacts all sensitive fields before persisting a security audit event.
 * Failures are caught and reported safely so audit write issues never leak
 * secrets or crash request handling.
 */
export async function recordSecurityAudit(
  entry: SecurityAuditInput,
  writer?: SecurityAuditWriter,
): Promise<void> {
  const redactedMeta = redactSensitiveData(entry.metadata ?? {}).value;
  const redactedReason = entry.reason
    ? String(redactSensitiveData(entry.reason).value).slice(0, 500)
    : null;

  const sanitized: SecurityAuditInput = {
    action: safeTruncate(entry.action, 100) ?? 'unknown',
    severity: entry.severity ?? 'info',
    outcome: entry.outcome,
    requestId: safeTruncate(entry.requestId, 120),
    actorUserId: entry.actorUserId ?? null,
    actorKeyId: safeTruncate(entry.actorKeyId, 80),
    actorRole: safeTruncate(entry.actorRole, 40),
    actorLabel: safeTruncate(entry.actorLabel, 160),
    orgId: safeTruncate(entry.orgId, 100),
    resourceType: safeTruncate(entry.resourceType, 80),
    resourceId: safeTruncate(entry.resourceId, 160),
    ipAddress: safeTruncate(entry.ipAddress, 100),
    userAgent: safeTruncate(entry.userAgent, 240),
    reason: redactedReason,
    metadata: redactedMeta,
  };

  if (writer) {
    try {
      await writer(sanitized);
    } catch (err) {
      console.error('Security audit writer error:', err instanceof Error ? err.name : 'Error');
    }
    return;
  }

  try {
    await db.insert(securityAuditLogs).values({
      auditId: `aud-${crypto.randomBytes(8).toString('hex')}`,
      requestId: sanitized.requestId ?? null,
      action: sanitized.action,
      severity: sanitized.severity ?? 'info',
      outcome: sanitized.outcome,
      actorUserId: sanitized.actorUserId ?? null,
      actorKeyId: sanitized.actorKeyId ?? null,
      actorRole: sanitized.actorRole ?? null,
      actorLabel: sanitized.actorLabel ?? null,
      orgId: sanitized.orgId ?? null,
      resourceType: sanitized.resourceType ?? null,
      resourceId: sanitized.resourceId ?? null,
      ipAddress: sanitized.ipAddress ?? null,
      userAgent: sanitized.userAgent ?? null,
      reason: sanitized.reason ?? null,
      metadata: sanitized.metadata ?? {},
    });
  } catch (err) {
    console.error('Security audit persistence failed:', err instanceof Error ? err.name : 'Error');
  }
}
