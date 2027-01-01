# ProofFlow Cryptography Specification

This specification documents the exact canonicalization, hashing, Merkle tree, Ed25519 signature, and verification algorithms implemented across:
- **Server:** `src/server/crypto.ts`, `src/server/merkle.ts`, `src/server/signing.ts`, `src/server/proof-bundle.ts`
- **Python Offline Verifier:** `python-sdk/proofflow/crypto.py`, `python-sdk/proofflow/merkle.py`, `python-sdk/proofflow/verify.py`
- **Browser Offline Verifier:** `src/lib/offline-verify.ts`

For legacy migration notes and bundle field layouts, also see [CRYPTOGRAPHIC_ARCHITECTURE.md](CRYPTOGRAPHIC_ARCHITECTURE.md) and [PROOF_BUNDLE_SPEC.md](PROOF_BUNDLE_SPEC.md).

---

## 1. Design Goals & Honesty Boundary

ProofFlow provides **tamper-evident execution provenance**:

- **Guarantees:** Any post-recording alteration, reordering, duplication, insertion, deletion, or parent-link tampering of hashed event records is mathematically detectable. With Ed25519 signing enabled and a pinned/external public key, tail truncation and full-chain rewrites are also detectable.
- **Does NOT guarantee:**
  - That an AI model's output, reasoning, or factual claims are accurate, truthful, or safe.
  - That a dishonest producer did not fabricate an event *before* hashing and signing it.
  - Protection against a compromised signing private key (unless rotated/revoked before reuse).

---

## 2. Canonical Serialization (RFC 8785 JCS)

Before hashing or signing, JSON objects are serialized using **RFC 8785 JSON Canonicalization Scheme (JCS)**:
- **Node.js:** `canonicalize` library wrapped with strict pre-validation rejecting `undefined`, `NaN`, `Infinity`, `-Infinity`, `BigInt`, `Symbol`, `Function`, and non-plain objects (`Date`, `Map`, `Set`, `RegExp`).
- **Python:** Pure-Python RFC 8785 implementation in `python-sdk/proofflow/crypto.py`:
  - Object keys sorted by **UTF-16BE code units** (matching JavaScript/ECMAScript ordering).
  - Minimal shortest round-trip IEEE-754 numeric formatting matching ECMAScript `Number.toString()`.
  - Standard control-character escaping per RFC 8785 §3.2.2.2.
  - Rejects `NaN`, `Infinity`, `-Infinity`, and non-JSON types.

This guarantees identical UTF-8 byte sequences between Node.js and Python for cross-language hash and signature verification.

---

## 3. Event Hashing & Hash Chaining (`pf-ev-v2`)

### Genesis Previous Hash
Event `sequence_index = 0` uses 64 ASCII zero characters:
```text
GENESIS_PREV_HASH = "0000000000000000000000000000000000000000000000000000000000000000"
```

### Version 2 Event Envelope (`pf-ev-v2` — default)
```json
{
  "hash_version": "pf-ev-v2",
  "schema_version": 2,
  "event_id": "evt-001",
  "execution_id": "exec-abc",
  "sequence_index": 0,
  "parent_event_id": null,
  "agent_id": "agent-research",
  "agent_name": "Research Agent",
  "event_type": "agent_start",
  "label": "Research Agent",
  "input_payload": { "task": "Evaluate auditability" },
  "output_payload": { "stage": "started" },
  "metadata": {},
  "status": "success",
  "duration_ms": 0,
  "timestamp": "2026-12-31T00:00:00.000Z",
  "prev_hash": "0000000000000000000000000000000000000000000000000000000000000000"
}
```

Digest:
```text
event_hash = lowercase_hex(SHA-256(UTF-8(JCS(envelope_v2))))
```

For each subsequent event `i > 0`:
```text
event[i].prev_hash == event[i - 1].event_hash
```

### Legacy Compatibility (`pf-ev-v1`)
Historical rows recorded with `hash_version = "pf-ev-v1"` remain verifiable via `legacyCanonicalizeJsonV1` (which omits `hash_version`, `schema_version`, `agent_id`, and `duration_ms`). New events always write `pf-ev-v2`.

---

## 4. Domain-Separated Merkle Tree (`sha256-domain-separated-promote-v1`)

To support compact inclusion proofs and commitment signing without second-preimage ambiguity:

- **Leaf hash:**
  ```text
  leaf[i] = SHA-256( 0x00 || raw_32_bytes(event_hash[i]) )
  ```
- **Internal node hash:**
  ```text
  parent = SHA-256( 0x01 || raw_32_bytes(left) || raw_32_bytes(right) )
  ```
- **Odd-node rule (promote-up):**
  A lone trailing node at any tree level is promoted **unmodified** to the next level (it is NOT duplicated/hashed with itself, preventing CVE-2012-2459-style duplicate-leaf collisions).

### Inclusion Proofs
Each event `event_id` in a proof bundle includes a `proof` array of `{ "sibling": "<64-hex>", "position": "left" | "right" }`. Verifying from `leaf = hashMerkleLeaf(event_hash)` upward must reproduce the committed `merkle_root`.

---

## 5. Ed25519 Signed Commitments (`pf-commit-v1`)

When finalizing an execution with a configured signing key, ProofFlow builds:

```json
{
  "commitment_version": "pf-commit-v1",
  "execution_id": "exec-abc",
  "final_event_hash": "<64-hex>",
  "event_count": 7,
  "merkle_root": "<64-hex>",
  "committed_at": "2026-12-31T00:01:00.000Z",
  "key_id": "pf-ed25519-0123456789ab"
}
```

- **Signature:** Base64-encoded 64-byte **Ed25519** signature over `UTF-8(JCS(commitment))`.
- **Server signing:** `node:crypto` (`crypto.sign(null, canonicalBytes, privateKey)`).
- **Offline Python verification:** Pure-Python RFC 8032 Ed25519 verifier in `python-sdk/proofflow/verify.py` (zero third-party dependencies; supports SPKI PEM and JWK public keys).
- **Key ID derivation:** `pf-ed25519-` + first 12 lowercase hex chars of `SHA-256(SPKI_DER)`.

### Key Management & Rotation
- `PROOFFLOW_SIGNING_PRIVATE_KEY`: PKCS#8 PEM or base64 DER Ed25519 private key (**server-side only**, never committed, never prefixed with `VITE_`).
- `PROOFFLOW_SIGNING_KEY_ID`: Optional explicit key ID (derived automatically from public key if omitted).
- `PROOFFLOW_PUBLIC_KEYS_JSON`: JSON array of rotated or revoked historical public keys (`keyId`, `publicKeyPem`, `status`: `"active" | "rotated" | "revoked"`, `createdAt`, `rotatedAt`).
- **Public discovery:** `GET /.well-known/proofflow-keys.json` and `GET /api/v1/keys` expose **public keys only**.
- **Revocation check:** `SigningKeyRegistry.verifyCommitment` rejects signatures made by keys marked `"revoked"`.

---

## 6. Verification Checks (12-Point Chain Validation)

Both `verifyExecutionChain` (TypeScript) and `verify_event_chain` (Python) execute the same checks in order:

1. Non-empty event set check (`empty` if 0 events).
2. Supported `hash_version` (`pf-ev-v1` or `pf-ev-v2`, else `unsupported_version`).
3. Matching `execution_id` across every event.
4. Unique, non-empty `event_id` across the execution.
5. Strictly contiguous integer `sequence_index` (`0, 1, 2, ..., n-1`) with no duplicates or gaps.
6. Valid 64-character lowercase hex SHA-256 format for `prev_hash` and `event_hash`.
7. Valid ISO-8601 timestamp format and parseability.
8. Strict RFC 8785 canonicalization (rejects `NaN`/`Infinity`/unsupported types).
9. Recomputed SHA-256 `event_hash` equals stored `event_hash`.
10. `prev_hash` equals `GENESIS_PREV_HASH` for index `0`, else equals prior event's stored `event_hash`.
11. Valid `parent_event_id` reference (must be `null` or refer to a preceding event within the same execution).
12. Downstream taint propagation: once an event fails integrity checks, all subsequent events are flagged as untrusted downstream records.

When verifying a full Proof Bundle (`pf-bundle-v1`), ProofFlow additionally verifies:
- Recomputed Merkle root matches `bundle.merkle_root` and `commitment.merkle_root`.
- Every event's Merkle inclusion proof verifies against the recomputed root.
- Commitment metadata (`commitment_version`, `execution_id`, `event_count`, `final_event_hash`, `key_id`) matches the chain and bundle.
- Signing key presence/trust (against `trusted_public_keys` when supplied) and Ed25519 signature validity.

### Distinct Verification Statuses

| Status | Meaning |
| :--- | :--- |
| `verified` | All chain, Merkle, commitment, and (when present) signature checks passed. |
| `tampered` | Hash mismatch, broken `prev_hash` link, execution ID mismatch, Merkle mismatch, or invalid commitment/signature. |
| `invalid` | Structural error (sequence gap, duplicate ID/sequence, invalid hash hex, invalid timestamp, missing parent). |
| `empty` | Zero events exist for the execution. |
| `unsupported_version` | One or more events/bundles declare an unrecognized format/hash version. |

---

## 7. Tamper Attack Matrix

| Attack | Detected By | Result |
| :--- | :--- | :--- |
| Modify input/output payload, label, agent, status, or metadata | SHA-256 digest recomputation | `tampered` at edited event + downstream |
| Modify `duration_ms` or `timestamp` (`pf-ev-v2`) | SHA-256 digest recomputation | `tampered` at edited event + downstream |
| Reorder two events | `sequence_index`, `prev_hash`, & digest checks | `tampered` / `invalid` |
| Duplicate an event | Unique `event_id` & `sequence_index` checks | `invalid` |
| Delete a middle event | Contiguous `sequence_index` & `prev_hash` link | `tampered` |
| Delete trailing event(s) (tail truncation) | Signed commitment `event_count`, `final_event_hash`, & `merkle_root` | `tampered` |
| Recompute entire chain without signing key | Ed25519 signature check against pinned public key | `tampered` |
| Forge/alter signature bytes | RFC 8032 / `node:crypto` Ed25519 check | `tampered` |
| Substitute untrusted signing key | Caller-pinned `trusted_public_keys` check | `verified: false` (`key_trusted: false`) |

---

## 8. Proof Passport Verification (`pf-passport-v1`)

A **Proof Passport** is a redacted, auditor-friendly proof artifact generated by `src/server/proof-passport.ts`:
- Removes secrets, tokens, emails, and sensitive payload values via `src/server/redact.ts`.
- Never includes private signing keys.
- Bundles the Trust Score breakdown (integrity `40`, signatures `20`, completeness `15`, sequence consistency `15`, agent identity `10`), Merkle root, event hashes/summary, commitment, and public key metadata.
- Can be verified via `POST /api/v1/passport/verify` or exported as JSON/Markdown.

---

## 9. Threat Model & Known Limitations

| Threat | Current Mitigation | Remaining Limitation |
| :--- | :--- | :--- |
| Post-recording DB tampering | `pf-ev-v2` hash chain + Merkle root + Ed25519 commitment | Unsigned executions cannot detect full-chain recomputation unless checkpointed externally. |
| Compromised signing key | Key rotation/revocation via `PROOFFLOW_PUBLIC_KEYS_JSON` | Env-based key is software-resident; hardware/cloud KMS signer (`CommitmentSigner` interface) is recommended for high-assurance production. |
| Missing external checkpoint | Export Proof Passport/Bundle externally; pin `merkle_root` & public key | No live external blockchain/Irys anchoring is connected in this release. |
| Dishonest event producer | API key scopes + audit logs | Cannot prove an agent honestly reported what it actually sent to an external LLM/API. |
| Factual accuracy of AI output | Out of scope (clearly disclosed in UI and docs) | Cryptography proves **record integrity**, not **factual correctness**. |

---

## 10. Quick Working Example (Python Offline)

```python
from proofflow import GENESIS_PREV_HASH, compute_event_hash, compute_merkle_root, verify_event_chain

e0 = {
    "hash_version": "pf-ev-v2",
    "event_id": "evt-0",
    "execution_id": "exec-demo",
    "sequence_index": 0,
    "parent_event_id": None,
    "agent_id": "agent-1",
    "agent_name": "Research Agent",
    "event_type": "agent_start",
    "label": "Start Research Agent",
    "input_payload": {"topic": "Auditability"},
    "output_payload": {"stage": "started"},
    "metadata": {},
    "status": "success",
    "duration_ms": 12,
    "timestamp": "2026-12-31T00:00:00.000Z",
    "prev_hash": GENESIS_PREV_HASH,
}
e0["event_hash"] = compute_event_hash(**e0)

result = verify_event_chain("exec-demo", [e0])
assert result["status"] == "verified"
print("Merkle root:", compute_merkle_root([e0["event_hash"]]))
```

Runnable scripts are available in [`../examples/`](../examples/).
