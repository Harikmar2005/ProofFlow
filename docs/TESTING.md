# ProofFlow Testing Guide

ProofFlow includes automated TypeScript/Node test suites covering security, cryptography, multi-agent execution, hardening, audit fixes, innovation features, and the guided hackathon demo, plus a pure-Python SDK/cryptography test suite.

---

## 1. Test Commands

```bash
# TypeScript type checking (tsc --noEmit)
npm run typecheck

# All 7 Node.js test suites (uses tsx --test)
npm test

# Pure-Python RFC 8785, Merkle, & RFC 8032 Ed25519 tests
npm run test:python

# Production Vite frontend build
npm run build

# Run full production verification pipeline
npm run verify:prod
```

---

## 2. Node.js Test Suites

Configured in `package.json`:

| Test File | Coverage |
| :--- | :--- |
| `tests/security-phase2a.test.ts` | Auth middleware, API key scoping/hashing, tenant access checks, secret handling. |
| `tests/crypto-phase2b.test.ts` | RFC 8785 canonicalization, `pf-ev-v1`/`pf-ev-v2` hashing, 12-check chain verification, Merkle proofs, Ed25519 commitments, key rotation/revocation. |
| `tests/engine-phase3.test.ts` | Multi-agent engine, tool invocations, workflow execution, event sequencing. |
| `tests/hardening-phase4.test.ts` | Rate limiting, WS origin/ticket checks, payload caps, error sanitization, security audit logs. |
| `tests/audit-fixes.test.ts` | Regression tests from technical audit fixes. |
| `tests/innovation.test.ts` | Trust Score, Proof Passport, redaction, public shares, Incident Investigation, workflow comparator, Tamper Lab, Irys local adapter. |
| `tests/hackathon-demo.test.ts` | Isolated `/api/v1/hackathon-demo/*` start/state/tamper/verify/reset lifecycle and non-mutation guarantees. |

## 3. Python Test Suite

| Test File | Coverage |
| :--- | :--- |
| `tests/test_python_crypto.py` | Cross-language RFC 8785 JCS parity, `pf-ev-v2` hashing, Merkle root & inclusion proofs, 12-check chain verification, and pure-Python RFC 8032 Ed25519 verification. |

## 4. Python SDK Example Smoke Checks

```bash
PYTHONPATH=python-sdk python3 examples/basic_workflow.py
PYTHONPATH=python-sdk python3 examples/multi_agent_workflow.py
PYTHONPATH=python-sdk python3 examples/verify_proof.py
PYTHONPATH=python-sdk python3 examples/tamper_detection.py
```

---

## 5. Latest Verified Results

Recorded on **2026-12-31**:

- `npm run typecheck` (`tsc --noEmit`): **0 errors**
- `npm test`: **70/70 passed** (23 suites)
- `npm run test:python`: **6/6 passed**
- `npm run build` (`vite build`): **Succeeded**
- Dependency audit (`bun audit`): **0 critical, 0 high**, 1 moderate dev-only advisory (`esbuild <=0.24.2` transitive dependency inside dev tooling)

---

## 6. Contributing New Tests

- Add unit/integration tests alongside the closest domain file in `tests/*.test.ts` (using Node's built-in `node:test` and `node:assert/strict`).
- Ensure any new test file is appended to the `"test"` script in `package.json`.
- For cryptographic changes, always add matching vectors to both `tests/crypto-phase2b.test.ts` **and** `tests/test_python_crypto.py` to preserve cross-language parity between JavaScript and Python.
- Never commit secrets, real user tokens, or live private keys in test fixtures — generate ephemeral Ed25519 keys per test.
