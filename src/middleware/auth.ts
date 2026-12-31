import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq, and } from 'drizzle-orm';
import crypto from 'node:crypto';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { apiKeys, users } from '../db/schema.ts';
import { extractRequestContext, recordSecurityAudit, type SecurityAuditWriter } from '../server/audit-log.ts';

export type UserRole = 'admin' | 'developer' | 'auditor';
export type ApiKeyScope = 'read' | 'ingest' | 'admin';

export const ALLOWED_SCOPES_FOR_ROLE: Readonly<Record<UserRole, readonly ApiKeyScope[]>> = {
  auditor: ['read'],
  developer: ['read', 'ingest'],
  admin: ['read', 'ingest', 'admin'],
};

export const ROLE_TO_MAX_SCOPE: Readonly<Record<UserRole, ApiKeyScope>> = {
  auditor: 'read',
  developer: 'ingest',
  admin: 'admin',
};

const SCOPE_RANK: Readonly<Record<ApiKeyScope, number>> = {
  read: 1,
  ingest: 2,
  admin: 3,
};

export interface ResolvedActor {
  userId: number;
  role: UserRole;
  authType: 'user' | 'api_key';
  scope: ApiKeyScope;
  label: string;
  orgId?: string | null;
  keyId?: string;
  uid?: string;
  email?: string;
}

export interface AuthRequest extends Request {
  requestId?: string;
  user?: DecodedIdToken;
  userRecord?: {
    id: number;
    uid: string;
    email: string;
    displayName: string;
    role: string;
    orgId?: string | null;
  };
  apiKeyRecord?: {
    keyId: string;
    userId: number;
    roleScope: string;
    name: string;
  };
  actorLabel?: string;
  resolvedActor?: ResolvedActor;
}

/**
 * Authoritative multi-tenant authorization check used by REST and WebSocket layers.
 * Demo resources (isDemo === true) are readable by authenticated or guest preview callers;
 * private resources strictly require admin role, owner match, or matching server-managed orgId.
 */
export function canAccessTenantResource(
  actor: Pick<ResolvedActor, 'userId' | 'role' | 'orgId' | 'label'> | null,
  resource: {
    isDemo?: boolean;
    ownerId?: number | null;
    orgId?: string | null;
    triggeredBy?: string | null;
  },
  mode: 'read' | 'write' = 'read',
): boolean {
  if (mode === 'read' && resource.isDemo) return true;
  if (!actor) return false;
  if (actor.role === 'admin') return true;
  if (mode === 'write' && resource.isDemo) return true;
  if (resource.ownerId != null && resource.ownerId === actor.userId) return true;
  if (resource.orgId && actor.orgId && resource.orgId === actor.orgId) return true;
  if (resource.ownerId == null && resource.triggeredBy && resource.triggeredBy === actor.label) {
    return true;
  }
  return false;
}

export function normalizeRole(raw: string | null | undefined): UserRole {
  if (raw === 'admin' || raw === 'developer' || raw === 'auditor') {
    return raw;
  }
  return 'auditor';
}

export function normalizeScope(raw: string | null | undefined): ApiKeyScope | null {
  if (raw === 'read' || raw === 'ingest' || raw === 'admin') {
    return raw;
  }
  return null;
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function parseAdminEmails(rawEnv: string | undefined = process.env.ADMIN_EMAILS): Set<string> {
  if (!rawEnv) return new Set();
  return new Set(
    rawEnv
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Bootstrap admin check: only matches explicitly allowlisted emails when the
 * identity provider indicates the email is verified.
 */
export function isBootstrapAdminEmail(
  email: string | undefined,
  emailVerified: boolean | undefined,
  rawAdminEmails: string | undefined = process.env.ADMIN_EMAILS,
): boolean {
  if (!email || emailVerified === false) return false;
  const allowlist = parseAdminEmails(rawAdminEmails);
  return allowlist.has(email.trim().toLowerCase());
}

/**
 * Feature flag for destructive demo tamper/restore operations.
 * Hard-disabled whenever NODE_ENV === 'production', even if ENABLE_TAMPER_DEMO is set.
 */
export function isTamperDemoEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') {
    return false;
  }
  return env.ENABLE_TAMPER_DEMO === 'true';
}

/**
 * Returns true only if a user holding `userRole` is allowed to mint an API key
 * with `requestedScope` (prevents privilege escalation via API keys).
 */
export function canMintApiKeyScope(userRole: string, requestedScope: string): boolean {
  const role = normalizeRole(userRole);
  const scope = normalizeScope(requestedScope);
  if (!scope) return false;
  return ALLOWED_SCOPES_FOR_ROLE[role].includes(scope);
}

/**
 * Returns true if `grantedScope` satisfies any scope in `requiredScopes`.
 * Scope hierarchy: admin >= ingest >= read.
 */
export function scopeSatisfies(
  grantedScope: ApiKeyScope,
  requiredScopes: readonly ApiKeyScope[],
): boolean {
  const grantedRank = SCOPE_RANK[grantedScope];
  return requiredScopes.some((required) => grantedRank >= SCOPE_RANK[required]);
}

function safeAuthLog(context: string, err: unknown): void {
  const errObj = err as { code?: unknown; name?: unknown } | null;
  const safeCode = typeof errObj?.code === 'string' ? errObj.code : undefined;
  const safeName = typeof errObj?.name === 'string' ? errObj.name : 'Error';
  console.error(`${context}:`, safeCode ? `${safeName} (${safeCode})` : safeName);
}

export interface AuthDependencies {
  verifyIdToken?: (token: string) => Promise<DecodedIdToken>;
  getOrCreateUser?: (decoded: DecodedIdToken) => Promise<{
    id: number;
    uid: string;
    email: string;
    displayName: string;
    role: string;
    orgId?: string | null;
  }>;
  lookupApiKey?: (keyHash: string) => Promise<{
    id: number;
    keyId: string;
    userId: number;
    roleScope: string;
    name: string;
    isActive: boolean;
    expiresAt?: Date | null;
    revokedAt?: Date | null;
  } | null>;
  touchApiKey?: (id: number) => Promise<void>;
  lookupUserById?: (userId: number) => Promise<{
    id: number;
    uid: string;
    email: string;
    displayName: string;
    role: string;
    orgId?: string | null;
  } | null>;
  auditWriter?: SecurityAuditWriter;
}

async function defaultLookupApiKey(keyHash: string) {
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
    .where(and(eq(apiKeys.keyHash, keyHash), eq(apiKeys.isActive, true)));
  return keyRow ?? null;
}

async function defaultTouchApiKey(id: number): Promise<void> {
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, id));
}

async function defaultLookupUserById(userId: number) {
  const [userRow] = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      orgId: users.orgId,
    })
    .from(users)
    .where(eq(users.id, userId));
  return userRow ?? null;
}

export async function getOrCreateUserFromToken(
  decoded: DecodedIdToken,
  rawAdminEmails: string | undefined = process.env.ADMIN_EMAILS,
) {
  const uid = decoded.uid;
  const rawEmail = typeof decoded.email === 'string' && decoded.email.trim() ? decoded.email.trim() : null;
  const email = rawEmail ?? `${uid}@no-email.proofflow.local`;
  const displayName =
    typeof decoded.name === 'string' && decoded.name.trim()
      ? decoded.name.trim()
      : rawEmail?.split('@')[0] || 'Developer';

  const [existing] = await db.select().from(users).where(eq(users.uid, uid));
  if (existing) {
    // Never silently promote or alter an existing user's role on login.
    return existing;
  }

  // Only grant 'admin' on initial account creation when explicitly allowlisted and verified.
  const initialRole: UserRole = isBootstrapAdminEmail(
    rawEmail ?? undefined,
    decoded.email_verified,
    rawAdminEmails,
  )
    ? 'admin'
    : 'developer';

  const [created] = await db
    .insert(users)
    .values({
      uid,
      email,
      displayName,
      role: initialRole,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email },
    })
    .returning();

  return created;
}

export function createAuthHandlers(deps: AuthDependencies = {}) {
  const verifyIdToken = deps.verifyIdToken ?? ((token: string) => adminAuth.verifyIdToken(token));
  const getOrCreateUser = deps.getOrCreateUser ?? ((decoded: DecodedIdToken) => getOrCreateUserFromToken(decoded));
  const lookupApiKey = deps.lookupApiKey ?? defaultLookupApiKey;
  const touchApiKey = deps.touchApiKey ?? defaultTouchApiKey;
  const lookupUserById = deps.lookupUserById ?? defaultLookupUserById;
  const auditWriter = deps.auditWriter;

  const optionalAuth = async (
    req: AuthRequest,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token) {
        try {
          req.user = await verifyIdToken(token);
          req.actorLabel = req.user.email || req.user.uid;
        } catch {
          // Ignore invalid optional token on public read routes only.
        }
      }
    }
    next();
  };

  const requireAuth = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Please sign in to continue.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Empty authentication token.' });
      return;
    }

    try {
      const decoded = await verifyIdToken(token);
      req.user = decoded;
      req.actorLabel = decoded.email || decoded.uid;
      next();
    } catch (error) {
      safeAuthLog('Error verifying Firebase ID token', error);
      const ctx = extractRequestContext(req);
      void recordSecurityAudit(
        {
          action: 'auth.failure',
          severity: 'warning',
          outcome: 'denied',
          ...ctx,
          reason: 'Invalid or expired bearer token.',
          metadata: { method: req.method, path: req.path },
        },
        auditWriter,
      );
      res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
    }
  };

  const requireAuthOrApiKey = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const apiKeyHeader = req.headers['x-api-key'];
    if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().length > 0) {
      try {
        const digest = hashApiKey(apiKeyHeader.trim());
        const keyRow = await lookupApiKey(digest);
        const ctx = extractRequestContext(req);

        if (!keyRow || !keyRow.isActive || keyRow.revokedAt) {
          void recordSecurityAudit(
            {
              action: 'auth.api_key_invalid',
              severity: 'warning',
              outcome: 'denied',
              ...ctx,
              actorKeyId: keyRow?.keyId ?? null,
              reason: keyRow?.revokedAt ? 'API key revoked.' : 'Invalid or inactive API key.',
              metadata: { method: req.method, path: req.path },
            },
            auditWriter,
          );
          res.status(401).json({ error: 'Unauthorized: Invalid or revoked API key.' });
          return;
        }

        if (keyRow.expiresAt && new Date(keyRow.expiresAt).getTime() <= Date.now()) {
          void recordSecurityAudit(
            {
              action: 'auth.api_key_expired',
              severity: 'warning',
              outcome: 'denied',
              ...ctx,
              actorUserId: keyRow.userId,
              actorKeyId: keyRow.keyId,
              reason: 'API key expired.',
              metadata: { method: req.method, path: req.path },
            },
            auditWriter,
          );
          res.status(401).json({ error: 'Unauthorized: API key has expired.' });
          return;
        }

        const keyScope = normalizeScope(keyRow.roleScope);
        if (!keyScope) {
          res.status(403).json({ error: 'Forbidden: API key has an invalid permission scope.' });
          return;
        }

        await touchApiKey(keyRow.id);

        req.apiKeyRecord = {
          keyId: keyRow.keyId,
          userId: keyRow.userId,
          roleScope: keyScope,
          name: keyRow.name,
        };
        req.actorLabel = `api-key:${keyRow.name}`;
        next();
        return;
      } catch (error) {
        safeAuthLog('API key lookup failed', error);
        res.status(500).json({ error: 'Authentication verification failed.' });
        return;
      }
    }

    await requireAuth(req, res, next);
  };

  /**
   * Resolves the authenticated principal (Firebase user or API key owner) with
   * authoritative server-side role, scope, and orgId information.
   */
  const resolveActor = async (req: AuthRequest): Promise<ResolvedActor | null> => {
    if (req.resolvedActor) return req.resolvedActor;

    if (req.apiKeyRecord) {
      const keyScope = normalizeScope(req.apiKeyRecord.roleScope);
      if (!keyScope) return null;
      const owner = await lookupUserById(req.apiKeyRecord.userId);
      const ownerRole = owner ? normalizeRole(owner.role) : 'developer';
      const actor: ResolvedActor = {
        userId: req.apiKeyRecord.userId,
        role: ownerRole,
        authType: 'api_key',
        scope: keyScope,
        label: req.actorLabel ?? `api-key:${req.apiKeyRecord.name}`,
        orgId: owner?.orgId ?? null,
        keyId: req.apiKeyRecord.keyId,
        uid: owner?.uid,
        email: owner?.email,
      };
      req.resolvedActor = actor;
      return actor;
    }

    if (req.user) {
      const userRow = req.userRecord ?? (await getOrCreateUser(req.user));
      req.userRecord = userRow;
      const role = normalizeRole(userRow.role);
      const actor: ResolvedActor = {
        userId: userRow.id,
        role,
        authType: 'user',
        scope: ROLE_TO_MAX_SCOPE[role],
        label: req.actorLabel ?? userRow.email,
        orgId: userRow.orgId ?? null,
        uid: userRow.uid,
        email: userRow.email,
      };
      req.resolvedActor = actor;
      return actor;
    }

    return null;
  };

  /**
   * Reusable authorization middleware enforcing API key scopes and user roles.
   * Rejects unauthenticated callers with 401 and under-privileged callers with 403.
   */
  const requireScope = (
    allowedScopes: readonly ApiKeyScope[],
    options?: { allowedRoles?: readonly UserRole[]; requireUserSession?: boolean },
  ) => {
    return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
      try {
        const actor = await resolveActor(req);
        if (!actor) {
          res.status(401).json({ error: 'Unauthorized: Authentication required.' });
          return;
        }

        if (options?.requireUserSession && actor.authType !== 'user') {
          res.status(403).json({
            error: 'Forbidden: This action requires a signed-in user session.',
          });
          return;
        }

        if (actor.authType === 'api_key') {
          // API keys are strictly bounded by their stored roleScope and cannot exceed owner role.
          const effectiveScope =
            SCOPE_RANK[actor.scope] <= SCOPE_RANK[ROLE_TO_MAX_SCOPE[actor.role]]
              ? actor.scope
              : ROLE_TO_MAX_SCOPE[actor.role];
          if (!scopeSatisfies(effectiveScope, allowedScopes)) {
            res.status(403).json({
              error: `Forbidden: API key scope '${actor.scope}' lacks required permission (${allowedScopes.join(' | ')}).`,
            });
            return;
          }
          if (
            allowedScopes.includes('admin') &&
            allowedScopes.length === 1 &&
            effectiveScope !== 'admin'
          ) {
            res.status(403).json({
              error: 'Forbidden: Administrator API key scope required.',
            });
            return;
          }
          next();
          return;
        }

        // Firebase user check
        if (options?.allowedRoles && !options.allowedRoles.includes(actor.role)) {
          res.status(403).json({
            error: `Forbidden: Role '${actor.role}' lacks permission for this action.`,
          });
          return;
        }

        if (!scopeSatisfies(actor.scope, allowedScopes)) {
          res.status(403).json({
            error: `Forbidden: Role '${actor.role}' lacks required permission (${allowedScopes.join(' | ')}).`,
          });
          return;
        }

        next();
      } catch (error) {
        safeAuthLog('Authorization check failed', error);
        res.status(500).json({ error: 'Authorization verification failed.' });
      }
    };
  };

  const requireRole = (allowedRoles: readonly UserRole[]) =>
    requireScope(['read'], { allowedRoles, requireUserSession: true });

  return {
    optionalAuth,
    requireAuth,
    requireAuthOrApiKey,
    requireScope,
    requireRole,
    resolveActor,
  };
}

const defaultHandlers = createAuthHandlers();

export const optionalAuth = defaultHandlers.optionalAuth;
export const requireAuth = defaultHandlers.requireAuth;
export const requireAuthOrApiKey = defaultHandlers.requireAuthOrApiKey;
export const requireScope = defaultHandlers.requireScope;
export const requireRole = defaultHandlers.requireRole;
export const resolveActor = defaultHandlers.resolveActor;
