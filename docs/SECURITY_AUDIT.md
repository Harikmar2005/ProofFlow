# ProofFlow — Security & Cryptographic Audit Summary

**Audit Date:** 2027-01-01  
**Dependency Audit Tool:** `bun audit` (matching `bun.lock`)  
**Status:** Verified with 2 P1 issues resolved and PoC-verified in the same turn. **Do not claim the application is "100% secure."**

---

## 1. Issues Discovered & Resolved

| Severity | Area | File | What Was Happening | Status | How It Was Fixed |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **P1** | Proof Passport Verification | `src/server/proof-passport.ts` | Malformed passports containing invalid hex `eventHash` or non-object event entries threw unhandled errors inside `computeEventHash` / `computeMerkleRoot`, causing `HTTP 500` on `POST /api/v1/passport/verify`. | **Fixed & Verified** | Added event entry validation and `try/catch` guards returning `status: "tampered"`, `internallyConsistent: false` (`HTTP 200`). Removed duplicate `merkle_root` check push. |
| **P1** | Signing Key Trust Labeling | `src/server/innovation-routes.ts`, `src/views/HackathonDemoView.tsx` | `POST /api/v1/hackathon-demo/:executionId/verify-passport` inserted the ephemeral demo key (`pf-demo-ephemeral-ed25519`) into `trustedPublicKeys`, causing `verifyProofPassport()` to report `keyTrustLevel: "trusted_registry"` instead of `"self_embedded"`. | **Fixed & Verified** | Only insert into `trustedPublicKeys` when `keyInfo.keyTrust === 'trusted_registry'`. Otherwise pass `undefined` so verification honestly reports `self_embedded` with warning. Added `Key Trust` label in UI. |

### Live PoC Verification (After `restart_dev_server`)
- **PoC 1 (Malformed hex `eventHash`):** `POST /api/v1/passport/verify` → Before: `HTTP 500`; After: **`HTTP 200`** (`status: "tampered"`, `internallyConsistent: false`).
- **PoC 2 (Ephemeral demo key honesty):** `POST /api/v1/hackathon-demo/:id/verify-passport` → Before: `keyTrustLevel: "trusted_registry"`; After: **`keyTrustLevel: "self_embedded"`**, matching `signingKeyTrust: "ephemeral_demo_key"` and `trustScore: 90/100`.
- **PoC 3 (Mutated passport detection):** Mutated `sanitizedOutput` → **`HTTP 200`** (`status: "tampered"`, `internallyConsistent: false`).

---

## 2. Safeguards Verified

| Area | Files | Verification |
| :--- | :--- | :--- |
| **Secrets & Credentials** | `src/server/env-config.ts`, `src/server/signing.ts`, grep scan | Zero hardcoded API keys, tokens, or private keys in source/docs/tests. Startup rejects `VITE_*` prefixes on sensitive variable names. |
| **Query Safety** | `src/db/*`, `src/server/*` | All queries use Drizzle ORM parameterized builders; zero `sql.raw()` or string concatenation found. |
| **Output & XSS Safety** | `src/views/*`, `src/components/*` | Zero `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval`, or `new Function` found. |
| **Auth & Tenant Isolation** | `src/middleware/auth.ts`, `tests/security-phase2a.test.ts` | Anon mutating calls return `401`; anon audit logs return `401`; read keys blocked from writes (`403`); developers cannot mint `admin` keys; cross-tenant writes blocked (`403`); demo reset rejects non-demo IDs (`400`). |
| **WebSocket Security** | `src/server/realtime.ts` | Single-use 30s ticket auth (`401` on reuse/anon), strict Origin allowlist (`403`), per-user connection cap (`429`), per-execution subscription checks. |
| **CORS, Headers & Limits** | `server.ts` | No wildcard CORS on authenticated routes; `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production, `256kb` JSON body limit, HTTP timeouts (`30s/35s/65s`). |
| **URL Safety (SSRF Guard)** | `src/server/url-safety.ts` | Blocks loopback, private RFC 1918, link-local `169.254.169.254`, IPv6 internal, and metadata hostnames. |
| **Tamper Lab Isolation** | `src/server/tamper-demo.ts`, `src/server/hackathon-demo.ts` | Mutations execute strictly on `structuredClone()` copies; original DB rows remain untouched and verified. |
| **Redaction** | `src/server/redact.ts` | Strips keys, tokens, emails, SSNs, card numbers, and PEM private keys from exported Proof Passports (`hasPrivateKey: false` verified live). |
| **Dependency Audit** | `bun audit` | **0 critical, 0 high** advisories. **1 moderate dev-only advisory:** `esbuild <=0.24.2` (`GHSA-67mh-4wv8-2f99`, dev server cross-origin read) transitive inside `drizzle-kit`, `tsx`, `vite`. |

---

## 3. Cryptographic Threat-Model Matrix

| Attack Scenario | Detected? | Mechanism |
| :--- | :---: | :--- |
| Modified event payload | **Yes** | SHA-256 `pf-ev-v2` digest recomputation |
| Modified metadata / duration / timestamp | **Yes** | Included in canonical RFC 8785 `pf-ev-v2` envelope |
| Deleted middle event | **Yes** | Contiguous `sequence_index` + `prev_hash` linkage |
| Deleted trailing event (tail truncation) | **Yes (when signed/checkpointed)** | Commitment `event_count`, `final_event_hash`, `merkle_root` |
| Reordered events | **Yes** | `sequence_index`, `prev_hash`, digest checks |
| Duplicated event | **Yes** | Unique `event_id` & `sequence_index` checks |
| Incorrect signature | **Yes** | `node:crypto` / pure-Python RFC 8032 Ed25519 verify |
| Incorrect verification key | **Yes** | Caller-pinned `trusted_public_keys` registry check |
| Incorrect trusted checkpoint | **Yes** | `knownCheckpoint` mismatch (`checkpointStatus: "mismatch"`) |
| Recomputed full chain without signing key | **Yes (when signed/pinned)** | Ed25519 signature fails against pinned public key |
| Malformed proof artifact | **Yes** | Safe schema/hex/JSON guards (`status: "tampered"` / `"invalid"`) |
| Dishonest producer fabricating data *before* hashing | **No** | Out of cryptographic scope (mitigated via API scopes & audits) |
| Factual inaccuracy / hallucination of AI output | **No** | Cryptography proves record integrity, **not** truthfulness |
| Compromised software signing key | **No (until revoked)** | Mitigate via `PROOFFLOW_PUBLIC_KEYS_JSON` rotation & planned KMS |

---

## 4. Remaining Security Risks
1. Software env-var signing key lacks hardware/KMS protection (mitigated structurally by `CommitmentSigner` interface).
2. In-memory rate limits and WS ticket store reset on restart and do not share state across multiple replicas.
3. No external immutable checkpoint anchoring (Irys / RFC 3161 / S3 Object Lock) is connected today.
4. No external penetration test, SOC 2, ISO 27001, or HIPAA certification has been performed.
5. `SECURITY.md` awaits owner's real private vulnerability contact.
