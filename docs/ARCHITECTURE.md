# ProofFlow Architecture

> **Don't just trust AI. Verify it.**

This document describes ProofFlow's actual runtime architecture, data flow, cryptographic pipeline, and deployment topology. Every component and diagram below maps directly to source files in this repository.

---

## 1. High-Level System Architecture

ProofFlow runs as a single Node.js + Express + TypeScript server (`server.ts`) that serves:
- The built React 19 + Vite SPA (`dist/` in production, Vite middleware in development).
- Versioned REST API endpoints under `/api/v1/*`.
- Authenticated real-time WebSocket streaming on `/ws`.
- Operational liveness/readiness probes (`/health`, `/healthz`, `/ready`, `/readyz`).
- Public Ed25519 signing key discovery (`/.well-known/proofflow-keys.json`).

```mermaid
flowchart TB
  subgraph Clients["Clients & Integrations"]
    UI["React 19 Web UI\n(Dashboard, Graph, Time Machine,\nTamper Lab, /demo)"]
    SDK["Python SDK\n(python-sdk/proofflow)"]
    CLI["Offline Verifier CLI\n(python3 -m proofflow.verify)"]
  end

  subgraph Server["ProofFlow Server (server.ts)"]
    EXP["Express HTTP Server\n(CORS, headers, rate limits,\nJSON 256kb cap, timeouts)"]
    AUTH["Auth Middleware\n(Firebase ID token + scoped API keys)"]
    API["Core API Router\n(src/server/api-routes.ts)"]
    INNOV["Innovation & Demo Router\n(src/server/innovation-routes.ts)"]
    WS["Realtime WebSocket Server\n(/ws, single-use tickets)"]
    CRYPTO["Cryptographic Engine\n(RFC 8785, SHA-256, Merkle, Ed25519)"]
    IRYS["Irys Blackboard Adapter\n(local_adapter mode only)"]
    DEMO["Guided Demo Engine\n(src/server/hackathon-demo.ts)"]
    PASS["Proof Passport & Redaction\n(proof-passport.ts, redact.ts)"]
  end

  subgraph Storage["Persistence Layer"]
    PG[("PostgreSQL\n(Drizzle ORM + migrations)")]
    MEM[("In-Memory Fallback\n(zero-setup evaluation)")]
  end

  subgraph External["External Services"]
    FB["Firebase Authentication\n(Google Sign-In)"]
    GEM["Optional Gemini API\n(server-side only)"]
  end

  UI -->|HTTP /api/v1| EXP
  UI -->|WebSocket /ws| WS
  UI -.->|ID token| FB
  SDK -->|HTTP /api/v1 + X-API-Key| EXP
  CLI -.->|Zero network / stdlib| PASS

  EXP --> AUTH --> API
  EXP --> INNOV
  API --> CRYPTO
  API --> WS
  API --> GEM
  INNOV --> DEMO --> CRYPTO
  INNOV --> IRYS --> CRYPTO
  INNOV --> PASS --> CRYPTO
  API --> PG
  API -.->|No DATABASE_URL / SQL_HOST| MEM
  INNOV --> PG
  INNOV -.->|No DATABASE_URL / SQL_HOST| MEM
```

---

## 2. Core Components

| Layer | Key Files | Responsibility |
| :--- | :--- | :--- |
| **Frontend Shell & Views** | `src/App.tsx`, `src/views/*`, `src/components/*` | Routing (History API including `/demo` and `?proof=<shareId>`), light/dark/system theme tokens, Execution Intelligence dashboard, `@xyflow/react` Intelligence Graph, Execution Time Machine, Trust Center, Tamper Lab, Incident Investigation, Proof Passport, Irys showcase. |
| **Browser Offline Verifier** | `src/lib/offline-verify.ts` | Verifies downloaded Proof Bundles (`pf-bundle-v1`) client-side without server round-trips. |
| **HTTP Entrypoint** | `server.ts` | Startup env validation, security headers, strict CORS allowlist, HTTP timeouts (`30s/35s/65s`), probes, `/.well-known/proofflow-keys.json`, graceful shutdown. |
| **Env Validation & Logging** | `src/server/env-config.ts` | Fail-fast validation (production TLS/origin checks) and secret-safe structured JSON logging. |
| **Auth & Rate Limiting** | `src/middleware/auth.ts`, `src/middleware/rate-limit.ts` | Firebase ID token verification (`firebase-admin`), SHA-256-hashed scoped API keys (`read`, `ingest`, `admin`), tenant access checks, per-IP/user rate limits. |
| **Core API** | `src/server/api-routes.ts` | Workflows, executions, event ingestion, verification, finalization, proof bundles, agents, tools, anomalies, API key management, settings, security audit logs. |
| **Innovation & Demo API** | `src/server/innovation-routes.ts` | Trust Score, Proof Passport & public shares, Incident Investigation, workflow comparison, Tamper Detection Lab, Irys showcase, and isolated `/hackathon-demo/*` endpoints. |
| **Cryptography** | `src/server/crypto.ts`, `src/server/merkle.ts`, `src/server/signing.ts`, `src/server/proof-bundle.ts` | RFC 8785 JCS canonicalization, `pf-ev-v2` SHA-256 hash chaining (`pf-ev-v1` backward compatible), domain-separated Merkle tree, Ed25519 `pf-commit-v1` signing and key registry. |
| **Proof Passport & Redaction** | `src/server/proof-passport.ts`, `src/server/redact.ts`, `src/server/trust-score.ts` | Builds redacted `pf-passport-v1` certificates (zero private keys), computes explainable 0–100 Trust Scores, exports JSON/Markdown reports. |
| **Forensics & Anomaly Engine** | `src/server/incident-investigator.ts`, `src/server/anomaly-detector.ts`, `src/server/workflow-comparator.ts` | Separates confirmed cryptographic violations from heuristic runtime anomalies; diffs executions across structure, tools, durations, and trust scores. |
| **Irys Blackboard Adapter** | `src/server/irys-swarm-adapter.ts` | Converts typed shared-blackboard entries (`irys-blackboard-adapter-v1`) into real `pf-ev-v2` hash chains. Operates strictly in `local_adapter` mode (`liveIrysNetworkConnected: false`). |
| **Realtime WebSockets** | `src/server/realtime.ts` | Single-use 30-second ticket auth (`POST /api/v1/ws-ticket`), origin allowlist, subscription access checks, connection caps (`200` total / `5` per user / `20` per IP). |
| **Database Layer** | `src/db/index.ts`, `src/db/schema.ts`, `drizzle/*` | Drizzle ORM PostgreSQL schema with remote TLS enforcement in production and automatic in-memory fallback when no DB credentials are set. |
| **Python SDK & Verifier** | `python-sdk/proofflow/*` | `httpx`-based recording client plus pure-Python stdlib RFC 8785, Merkle, and RFC 8032 Ed25519 offline verifier. |

---

## 3. Multi-Agent Execution Flow

```mermaid
sequenceDiagram
  autonumber
  participant Agent as Agent / Python SDK / Demo
  participant API as POST /api/v1/events
  participant Crypto as crypto.ts (pf-ev-v2)
  participant DB as PostgreSQL / In-Memory
  participant Anom as anomaly-detector.ts
  participant WS as Realtime /ws

  Agent->>API: Submit event (with optional Idempotency-Key)
  API->>API: Validate schema, auth scope, & payload cap
  API->>DB: Load latest execution event (prevHash, sequenceIndex)
  API->>Crypto: Canonicalize (RFC 8785) & compute SHA-256 eventHash
  Crypto-->>API: eventHash + chain fields
  API->>DB: Insert execution_event (+ tool_invocation if tool call)
  API->>Anom: Check rules (unknown agent, unlisted tool, failures)
  Anom-->>DB: Insert anomaly alert if rule triggered
  API->>WS: Broadcast event update to authorized subscribers
  API-->>Agent: 201 Created { eventId, sequenceIndex, prevHash, eventHash }
```

---

## 4. Proof Generation & Finalization Flow

```mermaid
flowchart LR
  E0["Event 0\nprevHash = 0000...0000"] -->|SHA-256 JCS| H0["eventHash 0"]
  H0 --> E1["Event 1\nprevHash = H0"]
  E1 -->|SHA-256 JCS| H1["eventHash 1"]
  H1 --> E2["Event N\nprevHash = H(N-1)"]
  E2 -->|SHA-256 JCS| HN["final_event_hash"]

  H0 --> L0["Leaf 0: SHA-256(0x00 || H0)"]
  H1 --> L1["Leaf 1: SHA-256(0x00 || H1)"]
  HN --> LN["Leaf N: SHA-256(0x00 || HN)"]

  L0 & L1 --> N0["Node: SHA-256(0x01 || L0 || L1)"]
  N0 & LN --> MR["merkle_root\n(odd node promoted unmodified)"]

  HN & MR --> C["Commitment (pf-commit-v1)\nexecution_id, event_count,\nfinal_event_hash, merkle_root,\ncommitted_at, key_id"]
  C -->|Ed25519 sign| SIG["Base64 Signature\n(64 bytes)"]
```

If `PROOFFLOW_SIGNING_PRIVATE_KEY` is configured on the server, finalization produces a signed commitment (`pf-commit-v1`). Without a configured signing key, finalization still computes and persists the SHA-256 Merkle root and final hash while honestly reporting `signingKeyConfigured: false`.

---

## 5. Verification Flow

```mermaid
flowchart TD
  Start["Load Execution Events / Proof Bundle"] --> Ver{"Check format & hash_version\n(pf-ev-v1 | pf-ev-v2)"}
  Ver -->|Unsupported| Unsup["status: unsupported_version"]
  Ver -->|Supported| Empty{"events.length == 0?"}
  Empty -->|Yes| Empt["status: empty"]
  Empty -->|No| Loop["For each event sorted by sequence_index:\n1. execution_id match  2. unique event_id\n3. contiguous sequence  4. 64-hex hash format\n5. valid ISO-8601 ts    6. JCS canonicalization\n7. recompute SHA-256    8. prev_hash == prior\n9. parent_event_id seen 10. propagate upstream break"]
  Loop --> Merkle["Recompute domain-separated Merkle root\n& verify per-event inclusion proofs"]
  Merkle --> Commit{"Commitment present?"}
  Commit -->|No| Res["Return chain + Merkle status\n(unsigned execution)"]
  Commit -->|Yes| Sig["Check commitment fields match chain/root,\ncheck key_id trust & not revoked,\nverify 64-byte Ed25519 signature"]
  Sig --> Result["Return verified / tampered / invalid"]
```

---

## 6. Tamper Detection Flow (Isolated)

Public tamper simulations in the **Tamper Detection Lab** (`POST /api/v1/tamper-lab/run`) and **Guided Hackathon Demo** (`POST /api/v1/hackathon-demo/:executionId/tamper`) never mutate stored database records:

```mermaid
sequenceDiagram
  autonumber
  participant User as User / Judge
  participant API as Tamper Lab / Demo Endpoint
  participant Store as Stored Execution
  participant Clone as In-Memory Clone
  participant Verifier as verifyExecutionChain + Merkle + Ed25519

  User->>API: Trigger tamper scenario (e.g., modified_payload)
  API->>Store: Read original events & commitment (read-only)
  API->>Clone: structuredClone(original)
  Clone->>Clone: Apply mutation on clone only
  API->>Verifier: Verify mutated clone against original commitment
  Verifier-->>API: { status: "tampered", firstBrokenEventId, affectedEventIds, issues }
  API-->>User: Forensic diff (original record untouched)
```

---

## 7. Proof Passport Export & Verification Flow

```mermaid
sequenceDiagram
  autonumber
  participant Owner as Workflow Owner / Demo
  participant Server as ProofFlow Server
  participant Redact as redact.ts
  participant Share as public_proof_shares
  participant Auditor as External Auditor / Reviewer

  Owner->>Server: GET /api/v1/executions/:id/passport (or POST /public-proof)
  Server->>Redact: Strip secrets, tokens, emails & private keys
  Server->>Server: Attach Trust Score, Merkle root, commitment, public key PEM/JWK
  Server-->>Owner: pf-passport-v1 JSON / Markdown report
  opt Public Share Link
    Server->>Share: Persist immutable snapshot (shareId, proofFingerprint, expiresAt)
    Owner-->>Auditor: Share ?proof=<shareId> URL
    Auditor->>Server: GET /api/v1/public/proof/:shareId
  end
  Auditor->>Server: POST /api/v1/passport/verify (or verify offline with Python CLI)
  Server-->>Auditor: Verified / Tampered result (zero private keys exposed)
```

---

## 8. Database Schema (ER Diagram)

Mapped directly from `src/db/schema.ts`:

```mermaid
erDiagram
  users ||--o{ api_keys : owns
  users ||--o{ workflows : owns
  users ||--o{ executions : owns
  users ||--o{ security_audit_logs : actor
  users ||--o{ public_proof_shares : creates

  workflows ||--o{ executions : contains
  executions ||--o{ execution_events : records
  executions ||--o{ tool_invocations : invokes
  executions ||--o{ integrity_checks : verified_by
  executions ||--o{ anomalies : flags

  execution_events ||--o{ tool_invocations : triggers
  execution_events ||--o{ anomalies : referenced_by

  users {
    serial id PK
    text uid UK
    text email
    text role
    text org_id
  }
  api_keys {
    serial id PK
    text key_id UK
    integer user_id FK
    text key_prefix
    text key_hash UK
    text role_scope
    boolean is_active
  }
  workflows {
    serial id PK
    text workflow_id UK
    text name
    text status
    boolean is_demo
  }
  agents {
    serial id PK
    text agent_id UK
    text name
    text agent_type
    boolean is_registered
  }
  executions {
    serial id PK
    text execution_id UK
    integer workflow_id FK
    text status
    text integrity_status
    text merkle_root
    text final_event_hash
    text commitment_signature
    text signing_key_id
  }
  execution_events {
    serial id PK
    text event_id UK
    integer execution_id FK
    integer sequence_index
    text parent_event_id
    text prev_hash
    text event_hash
    text hash_version
  }
  tool_invocations {
    serial id PK
    text invocation_id UK
    integer execution_id FK
    text event_id FK
    text tool_name
    text status
  }
  integrity_checks {
    serial id PK
    text check_id UK
    integer execution_id FK
    text status
    integer total_events_checked
    integer valid_events_count
    text first_broken_event_id
  }
  anomalies {
    serial id PK
    text alert_id UK
    integer execution_id FK
    text event_id FK
    text anomaly_type
    text severity
    text status
  }
  security_audit_logs {
    serial id PK
    text audit_id UK
    integer actor_user_id FK
    text action
    text outcome
    text severity
  }
  public_proof_shares {
    serial id PK
    text share_id UK
    text execution_id
    text workflow_id
    text proof_fingerprint
    boolean is_revoked
  }
```

---

## 9. Related Documentation

- [Cryptography Specification](CRYPTOGRAPHY.md)
- [Proof Bundle Specification](PROOF_BUNDLE_SPEC.md)
- [Irys Stateful Swarms Integration](IRYS_INTEGRATION.md)
- [API Reference](API.md)
- [Python SDK Guide](PYTHON_SDK.md)
- [Deployment Guide](../DEPLOYMENT.md)
