import type { NextFunction, Request, Response } from 'express';
import type { AuthRequest } from './auth.ts';

export interface RateLimitConsumeResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

/**
 * Pluggable rate-limit store interface so production multi-instance deployments
 * can supply a shared Redis/Memcached-backed implementation without changing route code.
 */
export interface RateLimitStore {
  consume(bucketKey: string, limit: number, windowMs: number, nowMs: number): RateLimitConsumeResult;
  reset?(): void;
}

interface WindowEntry {
  count: number;
  resetAtMs: number;
}

export function createInMemoryRateLimitStore(maxBuckets = 50_000): RateLimitStore {
  const buckets = new Map<string, WindowEntry>();
  let opsSincePrune = 0;

  function prune(nowMs: number): void {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAtMs <= nowMs) {
        buckets.delete(k);
      }
    }
    if (buckets.size > maxBuckets) {
      const excess = buckets.size - maxBuckets;
      let removed = 0;
      for (const k of buckets.keys()) {
        buckets.delete(k);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }

  return {
    consume(bucketKey, limit, windowMs, nowMs) {
      opsSincePrune += 1;
      if (opsSincePrune >= 500) {
        opsSincePrune = 0;
        prune(nowMs);
      }

      let entry = buckets.get(bucketKey);
      if (!entry || entry.resetAtMs <= nowMs) {
        entry = { count: 0, resetAtMs: nowMs + windowMs };
        buckets.set(bucketKey, entry);
      }

      entry.count += 1;
      const allowed = entry.count <= limit;
      const remaining = Math.max(0, limit - entry.count);
      const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((entry.resetAtMs - nowMs) / 1000));
      return {
        allowed,
        limit,
        remaining,
        resetAtMs: entry.resetAtMs,
        retryAfterSeconds,
      };
    },
    reset() {
      buckets.clear();
    },
  };
}

export interface RateLimitPolicy {
  name: string;
  limit: number;
  windowMs: number;
  keyGenerator?: (req: Request) => string;
  onExceeded?: (req: Request, result: RateLimitConsumeResult) => void;
}

function defaultKeyGenerator(req: Request): string {
  const authReq = req as AuthRequest;
  if (authReq.apiKeyRecord?.keyId) return `key:${authReq.apiKeyRecord.keyId}`;
  if (authReq.resolvedActor?.keyId) return `key:${authReq.resolvedActor.keyId}`;
  if (authReq.resolvedActor?.userId != null) return `user:${authReq.resolvedActor.userId}`;
  if (authReq.userRecord?.id != null) return `user:${authReq.userRecord.id}`;
  if (authReq.user?.uid) return `uid:${authReq.user.uid}`;
  return `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
}

export function createRateLimiter(store: RateLimitStore = createInMemoryRateLimitStore()) {
  return (policy: RateLimitPolicy) => {
    const keyFn = policy.keyGenerator ?? defaultKeyGenerator;
    return (req: Request, res: Response, next: NextFunction): void => {
      const nowMs = Date.now();
      const bucketKey = `${policy.name}:${keyFn(req)}`;
      const result = store.consume(bucketKey, policy.limit, policy.windowMs, nowMs);

      res.setHeader('X-RateLimit-Limit', String(result.limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAtMs / 1000)));

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        if (policy.onExceeded) {
          policy.onExceeded(req, result);
        }
        res.status(429).json({
          error: 'Too many requests. Please slow down and retry later.',
          retryAfterSeconds: result.retryAfterSeconds,
        });
        return;
      }

      next();
    };
  };
}
