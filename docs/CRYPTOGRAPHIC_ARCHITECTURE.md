# ProofFlow Cryptographic Architecture (Phase 2B)

This document specifies ProofFlow's versioned, independently verifiable execution provenance architecture implemented in Phase 2B.

## 1. Architecture Overview

```mermaid
flowchart LR
  E0[Event 0\npf-ev-v2\nprev=0x00..00] -->|event_hash| E1[Event 1\npf-ev-v2\nprev=H0]
  E1 -->|event_hash| E2[Event 2\npf-ev-v2\nprev=H1]
  E0 -->|0x00 || H0| L0[Leaf 0]
  E1 -->|0x00 || H1| L1[Leaf 1]
  E2 -->|0x00 || H2| L2[Leaf 2]
  L0 & L1 -->|0x01 || L0 || L1| N01[Node 0-1]
  L2 -.->|promote-up| L2P[Leaf 2]
  N01 & L2P -->|0x01 || N01 || L2| R[Merkle Root]
  R & E2 --> C[Execution Commitment\npf-commit-v1]
  C -->|Ed25519 Sign| S[Signed Proof Bundle\npf-bundle-v1]
  S -->|Offline Verify| V[Browser WebCrypto /\nNode / Python CLI]
```

Every finalized execution binds:
1. Each individual event via **RFC 8785 Canonical JSON (JCS) + SHA-256 hash chaining**.
2. The complete ordered event set via a **domain-separated SHA-256 Merkle tree**.
3. The final chain head, event count, Merkle root, timestamp, and `key_id` via an **Ed25519-signed execution commitment** (`pf-commit-v1`).
4. Exportable **self-contained proof bundles** (`pf-bundle-v1`) verifiable with zero network access and without trusting the ProofFlow server.

## 2. RFC 8785 Canonical JSON (JCS)

- **TypeScript (`src/server/crypto.ts`, `src/lib/offline-verify.ts`)**: Uses the maintained `canonicalize` package with strict pre-validation.
- **Python (`python-sdk/proofflow/crypto.py`)**: Pure-stdlib RFC 8785 JCS implementation sorting object keys by UTF-16 code units (`key.encode("utf-16-be")`) and formatting numbers with ECMA-262 shortest round-trip serialization.
- **Rejected inputs**: `undefined`, `NaN`, `Infinity`, `-Infinity`, `bigint`, `symbol`, `function`, and non-plain objects (`Date`, `Map`, `Set`, arbitrary class instances).
- **Parity vectors**: `tests/crypto-vectors.json` locks 8 canonical JSON vectors (including mixed-case keys, BMP/astral surrogate-pair key ordering `😀` vs `\ue000`, `1e-7`, `1e-6`, `1e20`, `1e21`, `3.141592653589793`, string escapes) and a golden `pf-ev-v2` SHA-256 digest.

## 3. Event Hash Versioning (`pf-ev-v1` vs `pf-ev-v2`)

| Version | Canonicalizer | Bound Fields | Status |
| :--- | :--- | :--- | :--- |
| `pf-ev-v1` | Legacy `legacyCanonicalizeJsonV1` | `event_id`, `execution_id`, `sequence_index`, `parent_event_id`, `agent_name`, `event_type`, `label`, `input_payload`, `output_payload`, `metadata`, `status`, `timestamp`, `prev_hash` | Read-only backward compatibility for pre-Phase 2B rows |
| `pf-ev-v2` | RFC 8785 JCS | All `pf-ev-v1` fields **plus** `hash_version`, `schema_version: 2`, `agent_id`, and `duration_ms` | Default for all newly ingested/seeded events |

Historical `pf-ev-v1` events are **never** silently rewritten or reinterpreted under `pf-ev-v2`. Unknown versions return `unsupported_version`.

## 4. 12-Check Hash-Chain Verification

`verifyExecutionChain()` (`src/server/crypto.ts`) and `verify_event_chain()` (`python-sdk/proofflow/crypto.py`) execute all 12 checks:
1. Non-empty chain check (`empty` status).
2. Supported `hash_version` check (`unsupported_version`).
3. Unique, non-empty `event_id`.
4. Contiguous `0..N-1` unique `sequence_index`.
5. `execution_id` matches the target execution (blocks cross-execution splicing).
6. Lowercase 64-hex SHA-256 format validation for `prev_hash` and `event_hash`.
7. Valid ISO-8601 timestamp format and parseability.
8. Strict genesis `prev_hash = "0" * 64` for index `0`.
9. Strict `prev_hash === previousEvent.event_hash` linkage.
10. Recomputed canonical SHA-256 digest equality.
11. `parent_event_id` existence in preceding events within the same execution.
12. Downstream taint propagation (`affectedEventIds` & `firstBrokenEventId`).

Distinct result statuses returned by API and UI:
`verified` | `tampered` | `invalid` | `empty` | `unsupported_version`.

## 5. Domain-Separated SHA-256 Merkle Tree

Construction ID: `sha256-domain-separated-promote-v1`.

- **Leaf**: `SHA-256( 0x00 || raw_32_bytes(event_hash) )`
- **Internal node**: `SHA-256( 0x01 || raw_32_bytes(left) || raw_32_bytes(right) )`
- **Odd node rule**: A lone trailing node at any level is promoted unmodified to the next level (never duplicated and re-hashed, preventing duplicate-leaf second-preimage ambiguity).
- Implemented identically in `src/server/merkle.ts`, `src/lib/offline-verify.ts`, and `python-sdk/proofflow/merkle.py`.

## 6. Ed25519 Commitments & Key Management Runbook

### Commitment Envelope (`pf-commit-v1`)
```json
{
  "commitment_version": "pf-commit-v1",
  "execution_id": "exec-...",
  "final_event_hash": "<64-hex>",
  "event_count": 12,
  "merkle_root": "<64-hex>",
  "committed_at": "2026-12-31T08:00:00.000Z",
  "key_id": "pf-ed25519-..."
}
```
Signed over UTF-8 bytes of RFC 8785 canonical JSON using Ed25519; signature stored as Base64 (64 raw bytes).

### Generating a Signing Keypair
```bash
node -e "import('./src/server/signing.ts').then(m => console.log(JSON.stringify(m.generateEd25519KeyPair('pf-prod-2026q4'), null, 2)))"
```

### Environment Variables (never commit private keys)
- `PROOFFLOW_SIGNING_PRIVATE_KEY`: PKCS#8 PEM (or Base64 DER) Ed25519 private key. If unset, ProofFlow **never** auto-generates an ephemeral key on startup; `POST /api/v1/executions/:id/finalize` returns `503`.
- `PROOFFLOW_SIGNING_KEY_ID`: Explicit key identifier (defaults to derived `pf-ed25519-<sha256-spki-prefix>`).
- `PROOFFLOW_PUBLIC_KEYS_JSON`: JSON array of rotated/revoked historical public keys:
  ```json
  [
    { "keyId": "pf-prod-2026q3", "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n", "status": "rotated" },
    { "keyId": "pf-prod-comp", "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n", "status": "revoked" }
  ]
  ```

### Key Rotation & Revocation
1. Generate a new Ed25519 keypair.
2. Move the previous public key into `PROOFFLOW_PUBLIC_KEYS_JSON` with `"status": "rotated"`.
3. Update `PROOFFLOW_SIGNING_PRIVATE_KEY` and `PROOFFLOW_SIGNING_KEY_ID` to the new key.
4. To revoke a compromised key, set its entry to `"status": "revoked"`; `SigningKeyRegistry.verifyCommitment()` rejects revoked and unknown keys.
5. Public keys are served read-only at `GET /.well-known/proofflow-keys.json` and `GET /api/v1/keys`. Private key material is never exposed.
6. For HSM/KMS integration, implement the `CommitmentSigner` interface in `src/server/signing.ts`.

## 7. Execution Finalization & Admin Reopen Lifecycle

- `POST /api/v1/executions/:id/finalize` (auth + `ingest`/`admin` scope):
  - Locks the execution row with `SELECT ... FOR UPDATE`.
  - Returns `409` if already finalized, `422` if chain verification is not `verified`, `503` if signing key is unconfigured.
  - Atomically computes Merkle root, signs `pf-commit-v1` commitment, and persists commitment metadata + `finalized_at`.
- `POST /api/v1/executions/:id/events`:
  - Locks the execution row with `FOR UPDATE` and rejects appends to finalized executions with `409 Conflict`.
- `POST /api/v1/executions/:id/reopen` (Firebase auth + `admin` role only):
  - Explicitly clears finalization and commitment fields for administrative correction.

## 8. Proof Bundles (`pf-bundle-v1`) & Offline Verification

Download a finalized execution's self-contained bundle:
```bash
curl -sS "https://<host>/api/v1/executions/<execution_id>/proof-bundle" -o bundle.json
```

Verify offline with **zero third-party Python dependencies** (pure Python stdlib RFC 8785 + Merkle + RFC 8032 Ed25519):
```bash
PYTHONPATH=python-sdk python3 -m proofflow.verify bundle.json
```
Exit code `0` indicates verified; `1` indicates failure.

Verify offline in the browser via the **Integrity Verification** view → **Verify Bundle Offline** (uses WebCrypto `SHA-256` and `Ed25519` + RFC 8785 `canonicalize`).

## 9. PostgreSQL Integrity & TLS

- **Versioned SQL migration**: `drizzle/0000_phase2b_crypto_integrity.sql` (journal: `drizzle/meta/_journal.json`).
- **Constraints enforced**:
  - `exec_events_seq_unique_idx` — unique `(execution_id, sequence_index)`.
  - `api_keys_hash_unique_idx` — unique `api_keys.key_hash`.
  - `tool_invocations.event_id → execution_events.event_id` (`ON DELETE cascade`).
  - `anomalies.event_id → execution_events.event_id` (`ON DELETE set null`).
- **TLS policy (`src/db/index.ts`, `src/db/drizzle.config.ts`)**:
  - Enforces `{ rejectUnauthorized: true }` for non-local TCP PostgreSQL hosts.
  - Disables TLS only for Unix sockets (e.g., `/cloudsql/...`), loopback (`127.0.0.1` / `localhost` / `::1`), or explicit `SQL_SSL=false`.
