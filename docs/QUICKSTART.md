# ProofFlow Quickstart

ProofFlow records multi-agent AI executions as RFC 8785 canonical, SHA-256 hash-chained events (`pf-ev-v2`), seals finalized runs with a Merkle root and Ed25519 signature (`pf-commit-v1`), and exports self-contained proof bundles (`pf-bundle-v1`) that can be verified completely offline.

## 1. Prerequisites

- Node.js 20+
- PostgreSQL 15+ (configured via `DATABASE_URL` or Cloud SQL env vars)
- Python 3.10+ (optional, for the Python SDK and offline verifier)

## 2. Environment Setup

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Key variables:
- `DATABASE_URL`: PostgreSQL connection string (or `SQL_HOST`, `SQL_PORT`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DATABASE`, `SQL_SSL`).
- `GEMINI_API_KEY`: Optional server-side API key for live Gemini 5-agent runs. Never exposed to the browser.
- `PROOFFLOW_SIGNING_PRIVATE_KEY`: Optional Ed25519 PKCS#8 private key (PEM or base64 DER) enabling `POST /api/v1/executions/:id/finalize`. When unset, finalization returns `503` explicitly rather than generating insecure ephemeral keys.
- `PROOFFLOW_ENABLE_TAMPER_DEMO`: Optional boolean flag (`true`) required to enable the legacy mutable `/tamper-demo` and `/restore-demo` endpoints on demo runs.

## 3. Install & Build

```bash
npm install
npm run lint
npm run build
```

## 4. Run Tests

```bash
npm test
npm run test:python
```

## 5. Run the Non-Destructive 8-Attack Tamper Demo

No database or server is required for the standalone cryptographic tamper-detection harness:

```bash
npx tsx scripts/tamper-demo.ts
```

It generates a synthetic 5-agent execution, signs it with an ephemeral in-memory Ed25519 key, verifies the original bundle (`VERIFIED`), runs 8 attack simulations on cloned copies (all rejected), and cross-checks the bundle with the Python offline verifier CLI.

## 6. Run a 5-Agent Workflow via API

Inspect available providers first (never returns secret values):

```bash
curl http://localhost:3000/api/v1/providers
```

Run an authenticated **mock** (offline, deterministic, explicitly tagged `isMock: true`) or **live Gemini** 5-agent workflow:

```bash
curl -X POST http://localhost:3000/api/v1/workflows/run \
  -H "Content-Type: application/json" \
  -H "x-api-key: pf_your_ingest_key" \
  -d '{
    "prompt": "Analyze verifiable multi-agent provenance requirements.",
    "provider": "mock",
    "autoFinalize": false
  }'
```

To use live Gemini, set `"provider": "gemini"` with `GEMINI_API_KEY` configured on the server. If `GEMINI_API_KEY` is missing, the endpoint returns HTTP `503` and never silently falls back to mock mode.

## 7. Verify & Export Evidence

1. Verify chain integrity: `POST /api/v1/executions/:id/verify`
2. Finalize & sign (requires `PROOFFLOW_SIGNING_PRIVATE_KEY`): `POST /api/v1/executions/:id/finalize`
3. Export proof bundle: `GET /api/v1/executions/:id/proof-bundle`
4. Run the non-destructive 8-attack tamper suite on cloned copies: `POST /api/v1/executions/:id/tamper-bundle-demo`
5. Verify offline in the browser (**Integrity Verification → Verify Bundle Offline**) or via Python:

```bash
PYTHONPATH=python-sdk python3 -m proofflow.verify proofflow-bundle-<id>.json --trusted-keys keys.json
```

See [CRYPTOGRAPHIC_ARCHITECTURE.md](./CRYPTOGRAPHIC_ARCHITECTURE.md), [PYTHON_SDK.md](./PYTHON_SDK.md), [PROOF_BUNDLE_SPEC.md](./PROOF_BUNDLE_SPEC.md), and [ENVIRONMENT_AND_TROUBLESHOOTING.md](./ENVIRONMENT_AND_TROUBLESHOOTING.md) for details.
