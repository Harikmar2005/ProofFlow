import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { UserRole } from '../middleware/auth.ts';

export const WS_SUBPROTOCOL = 'proofflow-v1';
export const WS_TICKET_PREFIX = 'pf-ticket-';

const TICKET_TTL_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_PAYLOAD_BYTES = 4096;
const DEFAULT_MAX_CONNECTIONS = 200;
const DEFAULT_MAX_PER_USER = 5;
const DEFAULT_MAX_PER_IP = 20;

export interface WsAuthenticatedUser {
  userId: number;
  role: UserRole;
  orgId?: string | null;
  uid?: string;
  email?: string;
  label: string;
}

export interface BroadcastTarget {
  executionId?: string;
  ownerUserId?: number | null;
  orgId?: string | null;
  isDemo?: boolean;
  adminOnly?: boolean;
}

export type WsBroadcaster = (
  eventType: string,
  payload: unknown,
  target?: BroadcastTarget,
) => void;

interface StoredTicket {
  user: WsAuthenticatedUser;
  expiresAt: number;
}

interface AuthedSocket extends WebSocket {
  isAlive?: boolean;
  pfUser?: WsAuthenticatedUser;
  pfIp?: string;
  pfSubscriptions?: Set<string>;
}

export interface RealtimeServerOptions {
  server: http.Server;
  path?: string;
  canAccessExecution: (user: WsAuthenticatedUser, executionId: string) => Promise<boolean>;
  allowedOrigins?: string[];
  maxConnections?: number;
  maxPerUser?: number;
  maxPerIp?: number;
  heartbeatIntervalMs?: number;
  isProduction?: boolean;
}

function hashTicket(ticket: string): string {
  return crypto.createHash('sha256').update(ticket).digest('hex');
}

function normalizeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function buildAllowedOriginSet(
  explicitOrigins?: string[],
  env: NodeJS.ProcessEnv = process.env,
): Set<string> {
  const allowed = new Set<string>();
  const addRaw = (raw: string | undefined) => {
    if (!raw) return;
    for (const part of raw.split(',')) {
      const normalized = normalizeOrigin(part.trim());
      if (normalized) allowed.add(normalized);
    }
  };
  if (explicitOrigins) {
    for (const origin of explicitOrigins) addRaw(origin);
  }
  addRaw(env.APP_URL);
  addRaw(env.ALLOWED_WS_ORIGINS);
  return allowed;
}

export function isOriginAllowed(
  originHeader: string | undefined,
  reqHost: string | undefined,
  forwardedHost: string | undefined,
  allowedOrigins: Set<string>,
  isProduction: boolean,
): boolean {
  // Non-browser clients (e.g. Node/Python scripts without Origin) are still ticket-authenticated.
  if (!originHeader) return true;

  const normalizedOrigin = normalizeOrigin(originHeader);
  if (!normalizedOrigin) return false;

  if (allowedOrigins.has(normalizedOrigin)) return true;

  // Allow exact same-origin requests matching Host or X-Forwarded-Host.
  let originHost: string;
  try {
    originHost = new URL(normalizedOrigin).host.toLowerCase();
  } catch {
    return false;
  }

  const candidateHosts = [
    reqHost?.trim().toLowerCase(),
    forwardedHost?.split(',')[0]?.trim().toLowerCase(),
  ].filter((h): h is string => Boolean(h));

  if (candidateHosts.includes(originHost)) return true;

  // In non-production dev environments only, permit loopback origins.
  if (!isProduction) {
    try {
      const parsed = new URL(normalizedOrigin);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

function extractTicketFromProtocols(protocolHeader: string | undefined): string | null {
  if (!protocolHeader) return null;
  const parts = protocolHeader.split(',').map((p) => p.trim());
  for (const part of parts) {
    if (part.startsWith(WS_TICKET_PREFIX)) {
      const candidate = part.slice(WS_TICKET_PREFIX.length);
      if (candidate.length >= 16) return candidate;
    }
  }
  return null;
}

function rejectUpgrade(socket: http.IncomingMessage['socket'], statusCode: number, text: string) {
  try {
    socket.write(
      `HTTP/1.1 ${statusCode} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${text}`,
    );
  } catch {
    // Socket may already be closed
  }
  socket.destroy();
}

function safeSend(socket: WebSocket, data: unknown): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  try {
    socket.send(JSON.stringify(data));
  } catch {
    // Ignore transient send errors; close handler cleans up state.
  }
}

export function createRealtimeServer(options: RealtimeServerOptions) {
  const wsPath = options.path ?? '/ws';
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';
  const allowedOrigins = buildAllowedOriginSet(options.allowedOrigins);
  const maxConnections = options.maxConnections ?? Number(process.env.WS_MAX_CONNECTIONS ?? DEFAULT_MAX_CONNECTIONS);
  const maxPerUser = options.maxPerUser ?? Number(process.env.WS_MAX_PER_USER ?? DEFAULT_MAX_PER_USER);
  const maxPerIp = options.maxPerIp ?? Number(process.env.WS_MAX_PER_IP ?? DEFAULT_MAX_PER_IP);
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;

  const tickets = new Map<string, StoredTicket>();
  const userConnectionCounts = new Map<number, number>();
  const ipConnectionCounts = new Map<string, number>();
  const executionSubscribers = new Map<string, Set<AuthedSocket>>();

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
    handleProtocols: (protocols) => {
      if (protocols.has(WS_SUBPROTOCOL)) {
        return WS_SUBPROTOCOL;
      }
      return false;
    },
  });

  function pruneExpiredTickets(): void {
    const now = Date.now();
    for (const [key, entry] of tickets.entries()) {
      if (entry.expiresAt <= now) {
        tickets.delete(key);
      }
    }
  }

  function issueTicket(user: WsAuthenticatedUser): { ticket: string; expiresInMs: number } {
    pruneExpiredTickets();
    const ticket = crypto.randomBytes(32).toString('base64url');
    tickets.set(hashTicket(ticket), {
      user,
      expiresAt: Date.now() + TICKET_TTL_MS,
    });
    return { ticket, expiresInMs: TICKET_TTL_MS };
  }

  function consumeTicket(rawTicket: string | null): WsAuthenticatedUser | null {
    if (!rawTicket) return null;
    pruneExpiredTickets();
    const hashed = hashTicket(rawTicket);
    const stored = tickets.get(hashed);
    if (!stored) return null;
    // Single-use ticket: delete immediately on redemption.
    tickets.delete(hashed);
    if (stored.expiresAt <= Date.now()) return null;
    return stored.user;
  }

  function removeSubscription(socket: AuthedSocket, executionId: string): void {
    socket.pfSubscriptions?.delete(executionId);
    const subs = executionSubscribers.get(executionId);
    if (subs) {
      subs.delete(socket);
      if (subs.size === 0) executionSubscribers.delete(executionId);
    }
  }

  function cleanupSocket(socket: AuthedSocket): void {
    if (socket.pfSubscriptions) {
      for (const executionId of Array.from(socket.pfSubscriptions)) {
        removeSubscription(socket, executionId);
      }
    }
    if (socket.pfUser) {
      const next = (userConnectionCounts.get(socket.pfUser.userId) ?? 1) - 1;
      if (next <= 0) userConnectionCounts.delete(socket.pfUser.userId);
      else userConnectionCounts.set(socket.pfUser.userId, next);
    }
    if (socket.pfIp) {
      const next = (ipConnectionCounts.get(socket.pfIp) ?? 1) - 1;
      if (next <= 0) ipConnectionCounts.delete(socket.pfIp);
      else ipConnectionCounts.set(socket.pfIp, next);
    }
  }

  const handleUpgrade = (req: http.IncomingMessage, socket: http.IncomingMessage['socket'], head: Buffer) => {
    let parsedPath = '';
    try {
      parsedPath = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (parsedPath !== wsPath) {
      return;
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const reqHost = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    const forwardedHost =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host']
        : undefined;

    if (!isOriginAllowed(originHeader, reqHost, forwardedHost, allowedOrigins, isProduction)) {
      rejectUpgrade(socket, 403, 'Forbidden Origin');
      return;
    }

    if (wss.clients.size >= maxConnections) {
      rejectUpgrade(socket, 429, 'Too Many Connections');
      return;
    }

    const clientIp = (
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      req.socket.remoteAddress ||
      'unknown'
    ).slice(0, 64);

    if ((ipConnectionCounts.get(clientIp) ?? 0) >= maxPerIp) {
      rejectUpgrade(socket, 429, 'Too Many Connections From IP');
      return;
    }

    const protocolHeader =
      typeof req.headers['sec-websocket-protocol'] === 'string'
        ? req.headers['sec-websocket-protocol']
        : undefined;
    const rawTicket = extractTicketFromProtocols(protocolHeader);
    const authedUser = consumeTicket(rawTicket);

    if (!authedUser) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }

    if ((userConnectionCounts.get(authedUser.userId) ?? 0) >= maxPerUser) {
      rejectUpgrade(socket, 429, 'Too Many Connections For User');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const authedSocket = ws as AuthedSocket;
      authedSocket.pfUser = authedUser;
      authedSocket.pfIp = clientIp;
      authedSocket.pfSubscriptions = new Set();
      authedSocket.isAlive = true;

      userConnectionCounts.set(authedUser.userId, (userConnectionCounts.get(authedUser.userId) ?? 0) + 1);
      ipConnectionCounts.set(clientIp, (ipConnectionCounts.get(clientIp) ?? 0) + 1);

      wss.emit('connection', authedSocket, req);
    });
  };

  options.server.on('upgrade', handleUpgrade);

  wss.on('connection', (ws) => {
    const socket = ws as AuthedSocket;
    const user = socket.pfUser;
    if (!user) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    safeSend(socket, {
      type: 'connected',
      payload: {
        message: 'ProofFlow authenticated real-time event stream connected',
        userId: user.userId,
        role: user.role,
      },
      timestamp: new Date().toISOString(),
    });

    socket.on('pong', () => {
      socket.isAlive = true;
    });

    socket.on('error', () => {
      cleanupSocket(socket);
      try {
        socket.terminate();
      } catch {
        // Ignore already-closed socket
      }
    });

    socket.on('close', () => {
      cleanupSocket(socket);
    });

    socket.on('message', async (rawData) => {
      let msg: { type?: unknown; executionId?: unknown };
      try {
        msg = JSON.parse(rawData.toString('utf8'));
      } catch {
        safeSend(socket, {
          type: 'error',
          code: 'INVALID_JSON',
          error: 'Malformed WebSocket message.',
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (msg.type === 'ping') {
        safeSend(socket, { type: 'pong', timestamp: new Date().toISOString() });
        return;
      }

      if (msg.type === 'subscribe' || msg.type === 'unsubscribe') {
        const executionId =
          typeof msg.executionId === 'string' ? msg.executionId.trim() : '';
        if (!executionId || executionId.length > 100) {
          safeSend(socket, {
            type: 'error',
            code: 'INVALID_EXECUTION_ID',
            error: 'A valid executionId is required.',
            timestamp: new Date().toISOString(),
          });
          return;
        }

        if (msg.type === 'unsubscribe') {
          removeSubscription(socket, executionId);
          safeSend(socket, {
            type: 'unsubscribed',
            payload: { executionId },
            timestamp: new Date().toISOString(),
          });
          return;
        }

        try {
          const allowed = await options.canAccessExecution(user, executionId);
          if (!allowed) {
            safeSend(socket, {
              type: 'error',
              code: 'FORBIDDEN',
              executionId,
              error: 'Forbidden: you do not have access to subscribe to this execution.',
              timestamp: new Date().toISOString(),
            });
            return;
          }

          if (!socket.pfSubscriptions) socket.pfSubscriptions = new Set();
          if (socket.pfSubscriptions.size >= 50 && !socket.pfSubscriptions.has(executionId)) {
            safeSend(socket, {
              type: 'error',
              code: 'SUBSCRIPTION_LIMIT',
              error: 'Maximum active subscriptions reached.',
              timestamp: new Date().toISOString(),
            });
            return;
          }

          socket.pfSubscriptions.add(executionId);
          let subs = executionSubscribers.get(executionId);
          if (!subs) {
            subs = new Set();
            executionSubscribers.set(executionId, subs);
          }
          subs.add(socket);

          safeSend(socket, {
            type: 'subscribed',
            payload: { executionId },
            timestamp: new Date().toISOString(),
          });
        } catch {
          safeSend(socket, {
            type: 'error',
            code: 'SUBSCRIPTION_ERROR',
            error: 'Unable to authorize subscription.',
            timestamp: new Date().toISOString(),
          });
        }
        return;
      }

      safeSend(socket, {
        type: 'error',
        code: 'UNKNOWN_MESSAGE_TYPE',
        error: 'Unsupported WebSocket message type.',
        timestamp: new Date().toISOString(),
      });
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      const socket = ws as AuthedSocket;
      if (socket.isAlive === false) {
        cleanupSocket(socket);
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      try {
        socket.ping();
      } catch {
        cleanupSocket(socket);
        socket.terminate();
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  const ticketCleanupTimer = setInterval(pruneExpiredTickets, 60_000);
  ticketCleanupTimer.unref?.();

  /**
   * Scoped, default-deny broadcaster. Never broadcasts private execution events
   * globally to all connected users.
   */
  const broadcast: WsBroadcaster = (eventType, payload, target = {}) => {
    const message = {
      type: eventType,
      payload,
      timestamp: new Date().toISOString(),
    };

    const delivered = new Set<AuthedSocket>();

    // Execution-scoped events: send ONLY to authorized subscribers or owner/org/admin.
    if (target.executionId) {
      const subscribers = executionSubscribers.get(target.executionId);
      if (subscribers) {
        for (const socket of subscribers) {
          if (socket.readyState !== WebSocket.OPEN || !socket.pfUser) continue;
          const isAuthorized =
            socket.pfUser.role === 'admin' ||
            Boolean(target.isDemo) ||
            (target.ownerUserId != null && socket.pfUser.userId === target.ownerUserId) ||
            Boolean(target.orgId && socket.pfUser.orgId && socket.pfUser.orgId === target.orgId);
          if (isAuthorized) {
            safeSend(socket, message);
            delivered.add(socket);
          }
        }
      }
    }

    for (const ws of wss.clients) {
      const socket = ws as AuthedSocket;
      if (delivered.has(socket) || socket.readyState !== WebSocket.OPEN || !socket.pfUser) continue;

      if (target.adminOnly) {
        if (socket.pfUser.role === 'admin') safeSend(socket, message);
        continue;
      }

      if (target.ownerUserId != null && socket.pfUser.userId === target.ownerUserId) {
        safeSend(socket, message);
        continue;
      }

      if (target.orgId && socket.pfUser.orgId && socket.pfUser.orgId === target.orgId) {
        safeSend(socket, message);
        continue;
      }

      if (target.isDemo) {
        safeSend(socket, message);
        continue;
      }

      // Default-deny for untargeted events: admins only, never global broadcast.
      if (socket.pfUser.role === 'admin') {
        safeSend(socket, message);
      }
    }
  };

  const close = async (): Promise<void> => {
    clearInterval(heartbeatTimer);
    clearInterval(ticketCleanupTimer);
    options.server.off('upgrade', handleUpgrade);
    for (const ws of wss.clients) {
      try {
        ws.close(1001, 'Server shutting down');
      } catch {
        ws.terminate();
      }
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  };

  return { wss, issueTicket, broadcast, close };
}
