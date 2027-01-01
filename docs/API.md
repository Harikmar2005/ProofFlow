# ProofFlow API Reference

Base URL (local development): `http://localhost:3000`
API Prefix: `/api/v1`

Never commit or expose API keys (`pf_...`), Firebase ID tokens, or private signing keys (`PROOFFLOW_SIGNING_PRIVATE_KEY`) in client-side code or public issues.

---

## 1. Authentication & Authorization

ProofFlow supports two authentication mechanisms:

| Mechanism | Header | Typical Use |
| :--- | :--- | :--- |
| **Firebase ID Token** | `Authorization: Bearer <idToken>` | Web UI sessions (Google Sign-In) |
| **Scoped API Key** | `X-API-Key: pf_<secret>` (or `Authorization: Bearer pf_<secret>`) | Python SDK, CI/CD, server-to-server ingestion |

API key scopes:
- `read`: Read executions, events, graphs, proof bundles, trust scores, passports.
- `ingest`: `read` plus create workflows/executions, ingest events, verify/finalize.
- `admin`: Full access including key management, audit logs, and cross-tenant reads.

Public endpoints (rate-limited, read-only or isolated in-memory simulations):
- Probes: `/health`, `/healthz`, `/ready`, `/readyz`
- Public key discovery: `/.well-known/proofflow-keys.json`, `/api/v1/keys`
- Public proof viewer: `GET /api/v1/public/proof/:shareId`
- Tamper Lab scenarios & isolated runs: `GET /api/v1/tamper-lab/scenarios`, `POST /api/v1/tamper-lab/run`
- Isolated passport verification: `POST /api/v1/passport/verify`
- Guided Hackathon Demo: `/api/v1/hackathon-demo/*`

---

## 2. Operational & Discovery Endpoints

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health`, `/healthz` | Public | Lightweight liveness probe (`{ status: "ok", service: "proofflow", uptimeSeconds }`). |
| `GET` | `/ready`, `/readyz` | Public | Readiness probe including DB status, latency, `signingKeyConfigured`, `irysIntegrationMode`, `liveIrysNetworkConnected: false`, WS count, and basic request metrics (no secrets). |
| `GET` | `/.well-known/proofflow-keys.json` | Public | Active, rotated, and revoked Ed25519 **public** signing keys (`keyId`, `algorithm`, `status`, `publicKeyPem`, `jwk`). Cached 300s. |
| `GET` | `/api/v1/health` | Public | API router health (`{ status: "ok", service: "proofflow-api", version: "v1" }`). |
| `GET` | `/api/v1/keys` | Public | Same public signing key registry under `/api/v1`. |
| `GET` | `/api/v1/providers` | Public | Lists configured AI/runtime provider metadata (never reveals keys). |

---

## 3. Core Workflow, Execution & Event Endpoints

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/overview` | `optionalAuth` | Dashboard KPIs, execution trends, integrity breakdown, agent/tool metrics. |
| `GET` | `/api/v1/workflows` | `optionalAuth` | List accessible workflows (with execution counts). |
| `POST` | `/api/v1/workflows` | Auth / API key (`ingest`) | Create a workflow (`{ name, description, tags?, status? }`). |
| `GET` | `/api/v1/workflows/:id` | `optionalAuth` | Get workflow metadata and its executions. |
| `POST` | `/api/v1/workflows/run` | Auth / API key (`ingest`) | Trigger a managed multi-agent workflow run. |
| `GET` | `/api/v1/executions` | `optionalAuth` | List executions (supports query filters). |
| `POST` | `/api/v1/executions` | Auth / API key (`ingest`) | Start a new execution (`{ workflowId, prompt }`). |
| `GET` | `/api/v1/executions/:id` | `optionalAuth` | Get execution details, status, commitment metadata, and latest check. |
| `POST` | `/api/v1/events` | Auth / API key (`ingest`) | Append a canonical `pf-ev-v2` hash-chained event. Supports `Idempotency-Key` header. |
| `GET` | `/api/v1/executions/:id/events` | `optionalAuth` | List ordered events for an execution. |
| `GET` | `/api/v1/executions/:id/graph` | `optionalAuth` | Get React Flow nodes/edges representing agents, tools, handoffs, and chain breaks. |
| `POST` | `/api/v1/executions/:id/verify` | Auth / API key / Demo | Run 12-check chain + Merkle + commitment verification and store an `integrity_checks` row. |
| `POST` | `/api/v1/executions/:id/finalize` | Auth / API key (`ingest`) | Compute Merkle root and sign `pf-commit-v1` commitment (when signing key configured). |
| `POST` | `/api/v1/executions/:id/reopen` | Auth / API key (`admin`) | Reopen a finalized execution (audited action). |
| `GET` | `/api/v1/executions/:id/proof-bundle` | `optionalAuth` | Export portable `pf-bundle-v1` JSON with events, Merkle root, inclusion proofs, commitment, and public key. |
| `POST` | `/api/v1/executions/:id/tamper-bundle-demo` | Auth / Demo | Non-destructive tampered bundle simulation (returns mutated clone only). |
| `POST` | `/api/v1/executions/:id/tamper-demo` | Auth / Demo | Demo-only reversible event mutation (backs up original record). |
| `POST` | `/api/v1/executions/:id/restore-demo` | Auth / Demo | Restores an execution mutated via `tamper-demo`. |
| `POST` | `/api/v1/demo/run` | Auth / Demo | Runs a standard demo execution. |

---

## 4. Agents, Tools, Integrity & Anomalies

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/agents` | `optionalAuth` | List registered agents and runtime execution statistics. |
| `GET` | `/api/v1/tools` | `optionalAuth` | List observed tool invocations, error rates, and average latency. |
| `GET` | `/api/v1/integrity/checks` | `optionalAuth` | List historical integrity verification checks. |
| `GET` | `/api/v1/anomalies` | `optionalAuth` | List detected runtime and cryptographic anomaly alerts. |
| `PATCH` | `/api/v1/anomalies/:alertId` | Auth / API key | Triage alert (`status`: `open` \| `investigating` \| `acknowledged`, `resolutionNotes`). |

---

## 5. Account, Settings, API Keys & Security Audit Logs

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/me` | `requireAuth` | Return authenticated user profile and preferences. |
| `PATCH` | `/api/v1/settings` | `requireAuth` | Update notification, security, and project preferences (cannot edit `role` or `orgId`). |
| `GET` | `/api/v1/security/audit-logs` | `requireAuth` (`admin`) | Query security audit logs. |
| `GET` | `/api/v1/api-keys` | `requireAuth` | List metadata of user's API keys (never returns raw key secrets). |
| `POST` | `/api/v1/api-keys` | `requireAuth` | Create scoped API key (secret returned **once** at creation). |
| `POST` | `/api/v1/api-keys/:keyId/rotate` | `requireAuth` | Rotate an API key and revoke/replace old credential. |
| `DELETE` | `/api/v1/api-keys/:keyId` | `requireAuth` | Permanently revoke an API key. |

---

## 6. Innovation Endpoints (Trust, Passport, Forensics, Tamper Lab, Irys)

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/executions/:id/trust-score` | `optionalAuth` | Explainable 0–100 Trust Score breakdown across 5 dimensions. |
| `GET` | `/api/v1/executions/:id/passport` | `optionalAuth` | Generate redacted Proof Passport (`pf-passport-v1`). |
| `GET` | `/api/v1/executions/:id/passport/report` | `optionalAuth` | Download Proof Passport report (`?format=json` or `?format=markdown`). |
| `POST` | `/api/v1/passport/verify` | Public (rate-limited) | Verify a submitted Proof Passport JSON payload. |
| `GET` | `/api/v1/public-proofs` | `requireAuthOrApiKey` | List caller's published public proof shares. |
| `POST` | `/api/v1/executions/:id/public-proof` | `requireAuthOrApiKey` | Publish a redacted, shareable snapshot (`shareId`, optional TTL). |
| `POST` | `/api/v1/public-proofs/:shareId/revoke` | `requireAuthOrApiKey` | Revoke a previously published public proof share. |
| `GET` | `/api/v1/public/proof/:shareId` | Public | Read-only view of an active, non-revoked public proof snapshot. |
| `GET` | `/api/v1/investigations` | `optionalAuth` | List executions needing forensic investigation. |
| `GET` | `/api/v1/executions/:id/investigate` | `optionalAuth` | Forensic report separating confirmed cryptographic violations from heuristic anomalies. |
| `GET` | `/api/v1/compare` | `optionalAuth` | Compare two executions (`?baseline=<id>&candidate=<id>`). |
| `GET` | `/api/v1/tamper-lab/scenarios` | Public | List the 7 isolated tamper attack scenarios. |
| `POST` | `/api/v1/tamper-lab/run` | Public (rate-limited) | Execute an isolated in-memory tamper scenario (`{ scenarioId }`). |
| `GET` | `/api/v1/irys/showcase` | `optionalAuth` | Get Irys adapter metadata (`mode: "local_adapter"`, `liveIrysNetworkConnected: false`) and showcase runs. |
| `POST` | `/api/v1/irys/showcase/run` | Auth / API key (`ingest`) | Run a local `irys-blackboard-adapter-v1` showcase workflow. |

---

## 7. Guided Hackathon Demo Endpoints (`/demo`)

Rate-limited, concurrency-capped, TTL-pruned, and fully isolated from production records:

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/hackathon-demo/start` | Launch an isolated 4-agent demo execution (`{ topic? }`). |
| `GET` | `/api/v1/hackathon-demo/:executionId/state` | Retrieve events, graph, verification, trust score, and Proof Passport. |
| `POST` | `/api/v1/hackathon-demo/:executionId/tamper` | Run non-destructive tamper simulation on an in-memory clone. |
| `POST` | `/api/v1/hackathon-demo/:executionId/verify-passport` | Verify the demo Proof Passport (including optional tampered test). |
| `GET` | `/api/v1/hackathon-demo/:executionId/passport/report` | Export demo Proof Passport as JSON or Markdown. |
| `POST` | `/api/v1/hackathon-demo/:executionId/reset` | Clear demo tamper simulation state cleanly. |

---

## 8. WebSocket Protocol (`/ws`)

1. **Obtain a single-use 30-second ticket** (authenticated):
   ```bash
   POST /api/v1/ws-ticket
   ```
   Returns `{ ticket: "pf-ticket-...", expiresInSeconds: 30 }`.
2. **Connect** using subprotocol `proofflow-v1` and pass the ticket:
   `ws://localhost:3000/ws?ticket=pf-ticket-...`
3. **Origin check:** Browser `Origin` headers must match the server host or `ALLOWED_WS_ORIGINS` / `APP_URL`.
4. **Limits:** Max `200` concurrent connections, `5` per user, `20` per IP, `4096` bytes max inbound payload, `30s` heartbeat.
5. **Authorization:** Subscriptions to specific executions are verified server-side via `canAccessExecution`.

---

## 9. Common Error Responses

All API errors return JSON with an `error` message (stack traces are never exposed):

| Status | Meaning |
| :--- | :--- |
| `400` | Invalid JSON body or Zod validation failure. |
| `401` | Missing, invalid, or expired auth token / API key. |
| `403` | Authenticated caller lacks scope, role, or tenant access (or blocked CORS origin). |
| `404` | Resource or unknown `/api/*` endpoint not found. |
| `409` | Conflict (e.g., duplicate sequence index or finalized execution modification). |
| `413` | Request payload exceeds `256kb` limit. |
| `429` | Rate limit exceeded or concurrent demo limit reached. |
| `500` | Unexpected server error (includes `requestId` for log correlation). |
| `503` | Readiness check failed (database unreachable). |

---

## 10. Quick `curl` Examples

```bash
# Check readiness & honest Irys adapter status
curl -s http://localhost:3000/ready | jq .

# Create a workflow (requires ingest API key)
curl -s -X POST http://localhost:3000/api/v1/workflows \
  -H "Content-Type: application/json" \
  -H "X-API-Key: pf_your_ingest_key" \
  -d '{"name":"Vendor Audit","description":"Multi-agent compliance workflow"}'

# Ingest a hash-chained event
curl -s -X POST http://localhost:3000/api/v1/events \
  -H "Content-Type: application/json" \
  -H "X-API-Key: pf_your_ingest_key" \
  -H "Idempotency-Key: evt-key-001" \
  -d '{
    "executionId": "exec-your-id",
    "agentId": "agent-research",
    "agentName": "Research Agent",
    "eventType": "agent_start",
    "label": "Start Research Agent",
    "inputPayload": {"task": "Inspect vendor"},
    "outputPayload": {"stage": "started"},
    "metadata": {},
    "status": "success",
    "durationMs": 20
  }'

# Verify an execution
curl -s -X POST http://localhost:3000/api/v1/executions/exec-your-id/verify \
  -H "X-API-Key: pf_your_ingest_key"
```
