import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq, and } from 'drizzle-orm';
import crypto from 'node:crypto';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { apiKeys, users } from '../db/schema.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  apiKeyRecord?: {
    keyId: string;
    userId: number;
    roleScope: string;
    name: string;
  };
  actorLabel?: string;
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        req.user = await adminAuth.verifyIdToken(token);
        req.actorLabel = req.user.email || req.user.uid;
      } catch {
        // Ignore invalid optional token on public read routes
      }
    }
  }
  next();
};

export const requireAuth = async (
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
    req.user = await adminAuth.verifyIdToken(token);
    req.actorLabel = req.user.email || req.user.uid;
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
};

export const requireAuthOrApiKey = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().length > 0) {
    try {
      const digest = hashApiKey(apiKeyHeader.trim());
      const [keyRow] = await db
        .select({
          id: apiKeys.id,
          keyId: apiKeys.keyId,
          userId: apiKeys.userId,
          roleScope: apiKeys.roleScope,
          name: apiKeys.name,
        })
        .from(apiKeys)
        .where(and(eq(apiKeys.keyHash, digest), eq(apiKeys.isActive, true)));

      if (!keyRow) {
        res.status(401).json({ error: 'Unauthorized: Invalid or revoked API key.' });
        return;
      }

      await db
        .update(apiKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(apiKeys.id, keyRow.id));

      req.apiKeyRecord = {
        keyId: keyRow.keyId,
        userId: keyRow.userId,
        roleScope: keyRow.roleScope,
        name: keyRow.name,
      };
      req.actorLabel = `api-key:${keyRow.name}`;
      next();
      return;
    } catch (error) {
      console.error('API key lookup failed:', error);
      res.status(500).json({ error: 'Authentication verification failed.' });
      return;
    }
  }

  await requireAuth(req, res, next);
};

export async function getOrCreateUserFromToken(decoded: DecodedIdToken) {
  const uid = decoded.uid;
  const email = decoded.email ?? 'developer@proofflow.local';
  const displayName =
    typeof decoded.name === 'string' && decoded.name.trim()
      ? decoded.name.trim()
      : email.split('@')[0] || 'Developer';

  const [existing] = await db.select().from(users).where(eq(users.uid, uid));
  if (existing) {
    return existing;
  }

  const [created] = await db
    .insert(users)
    .values({
      uid,
      email,
      displayName,
      role: 'admin',
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email },
    })
    .returning();

  return created;
}
