# ProofFlow Proof Bundle Specification (`pf-bundle-v1`)

A ProofFlow proof bundle is a self-contained JSON artifact exported by `GET /api/v1/executions/:id/proof-bundle` after an execution is finalized. Independent verifiers can validate every event, hash link, Merkle proof, and Ed25519 signature without trusting the ProofFlow server.

## Top-Level Schema

```json
{
  "proof_format_version": "pf-bundle-v1",
  "execution_id": "exec-...",
  "workflow_id": "wf-...",
  "generated_at": "2026-06-01T10:00:00.000Z",
  "event_count": 5,
  "final_event_hash": "<64 lowercase hex chars>",
  "merkle_root": "<64 lowercase hex chars>",
  "events": [ ... ],
  "merkle_proofs": {
    "evt-...": { ... }
  },
  "commitment": {
    "commitment_version": "pf-commit-v1",
    "execution_id": "exec-...",
    "final_event_hash": "<64 lowercase hex chars>",
    "event_count": 5,
    "merkle_root": "<64 lowercase hex chars>",
    "committed_at": "2026-06-01T10:00:01.000Z",
    "key_id": "pf-ed25519-..."
  },
  "signature": "<base64 Ed25519 signature (64 bytes decoded)>",
  "signing_key_id": "pf-ed25519-...",
  "public_key_pem": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n",
  "public_key_jwk": { "kty": "OKP", "crv": "Ed25519", "x": "...", "kid": "...", "use": "sig", "alg": "EdDSA" },
  "verification_metadata": {
    "hash_versions": ["pf-ev-v2"],
    "canonicalization": "RFC 8785 (JCS)",
    "merkle_construction": "pf-merkle-sha256-promote-v1",
    "signature_algorithm": "Ed25519",
    "commitment_version": "pf-commit-v1",
    "note": "..."
  }
}
```

## Cryptographic Primitives

1. **Canonical Serialization:** RFC 8785 (JCS) UTF-8 JSON bytes (`canonicalize` in TypeScript, custom RFC 8785 serializer in Python).
2. **Event Hash (`pf-ev-v2`):** SHA-256 over the canonical event record containing `hash_version`, `event_id`, `execution_id`, `sequence_index`, `parent_event_id`, `agent_id`, `agent_name`, `event_type`, `label`, `input_payload`, `output_payload`, `metadata`, `status`, `duration_ms`, `timestamp`, and `prev_hash`. Legacy `pf-ev-v1` events remain verifiable for historical records.
3. **Merkle Tree (`pf-merkle-sha256-promote-v1`):**
   - Leaf: `SHA-256(0x00 || raw_event_hash_bytes)`
   - Internal node: `SHA-256(0x01 || left_32_bytes || right_32_bytes)`
   - Odd trailing node: promoted unchanged to the next level (not duplicated), preventing CVE-2012-2459-style duplicate-leaf ambiguity.
4. **Execution Commitment (`pf-commit-v1`):** Ed25519 signature over the RFC 8785 canonical UTF-8 bytes of the `commitment` object.

## Offline Verification Rules

An independent verifier (browser WebCrypto, Node.js, or Python CLI) **must ignore** any self-asserted `verified: true` field on the bundle and verify all of the following:

1. `proof_format_version === "pf-bundle-v1"` and `commitment.commitment_version === "pf-commit-v1"`.
2. Non-empty, strictly ordered `events` with contiguous `sequence_index` starting at `0`, unique `event_id`s, and genesis `prev_hash` (`"0".repeat(64)`).
3. Every event's recomputed canonical SHA-256 digest matches `event_hash`, and each `prev_hash` equals the preceding event's `event_hash`.
4. `events.length === event_count === commitment.event_count`.
5. `events[last].event_hash === final_event_hash === commitment.final_event_hash`.
6. Recomputed Merkle root matches `merkle_root` and `commitment.merkle_root`.
7. Every event has a valid Merkle inclusion proof in `merkle_proofs`.
8. `commitment.key_id === signing_key_id`, the signing key exists in the verifier's trusted key set (and is not revoked), and the 64-byte Ed25519 signature is valid over canonical `commitment`.
