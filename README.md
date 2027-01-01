<div align="center">

<h1>ProofFlow</h1>

<p><strong>Don't just trust AI. Verify it.</strong></p>

<p>
  Open-source AI execution observability and verification platform that enables developers to record,
  reconstruct, inspect, and cryptographically verify multi-agent AI workflows.
</p>

<p>
  <a href="https://github.com/Harikmar2005/ProofFlow"><img src="https://img.shields.io/badge/Hackathon-Irys%20%C3%97%20Hack2skill-4F46E5?style=flat-square" alt="Irys Hackathon - Hack2skill" /></a>
  <img src="https://img.shields.io/badge/Stack-React%2019%20%7C%20Express%20%7C%20PostgreSQL-0F172A?style=flat-square" alt="Tech Stack" />
  <img src="https://img.shields.io/badge/Hash%20Chain-RFC%208785%20%2B%20SHA--256-16A34A?style=flat-square" alt="RFC 8785 and SHA-256" />
  <img src="https://img.shields.io/badge/Signatures-Ed25519%20(pf--commit--v1)-16A34A?style=flat-square" alt="Ed25519 Signatures" />
  <img src="https://img.shields.io/badge/Python%20SDK-Zero--Dep%20Offline%20Verifier-2563EB?style=flat-square" alt="Python SDK" />
  <img src="https://img.shields.io/badge/Irys-Local%20Adapter%20(Honest%20Mode)-D97706?style=flat-square" alt="Irys Local Adapter" />
</p>

<p>
  <a href="docs/QUICKSTART.md">Quick Start</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/CRYPTOGRAPHY.md">Cryptography</a> ·
  <a href="docs/API.md">API Reference</a> ·
  <a href="docs/PYTHON_SDK.md">Python SDK</a> ·
  <a href="docs/DEMO.md">3-Min Demo</a> ·
  <a href="DEPLOYMENT.md">Deploy</a>
</p>

</div>

---

> **Live Demo & Video Status:** No public production URL or recorded video link has been published yet. To run the interactive 3-minute guided demo locally right away, follow [Quick Start](#quick-start) and open **`http://localhost:3000/demo`**.

---

## Table of Contents

- [Problem Statement](#problem-statement)
- [Solution](#solution)
- [Key Features](#key-features)
- [How ProofFlow Works](#how-proofflow-works)
- [System Architecture](#system-architecture)
- [Technology Stack](#technology-stack)
- [Irys Stateful Swarms Integration](#irys-stateful-swarms-integration)
- [Quick Start](#quick-start)
- [Environment Configuration](#environment-configuration)
- [Python SDK Examples](#python-sdk-examples)
- [API Usage Examples](#api-usage-examples)
- [Screenshots](#screenshots)
- [Cryptographic Verification Model](#cryptographic-verification-model)
- [Security Considerations](#security-considerations)
- [Testing](#testing)
- [Deployment](#deployment)
- [Real-World Use Cases](#real-world-use-cases)
- [How ProofFlow Compares](#how-proofflow-compares)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Maintainer](#maintainer)

---

## Problem Statement

Modern multi-agent AI workflows research data, call external APIs, hand off decisions between agents, and execute consequential actions. When an organization needs to audit what happened:

- Standard logs stored in mutable databases can be **silently altered, reordered, or deleted** after the fact.
- Teams cannot easily **prove independently** to an auditor or partner that an exported execution report matches the original recorded sequence.
- Debugging multi-agent failures requires reconstructing historical agent state **without dangerously re-running side-effecting external tools**.

## Solution

**ProofFlow** bridges traditional AI observability and cryptographic auditability. Traditional observability focuses on understanding *what happened*; ProofFlow adds **independently checkable evidence of recorded execution integrity**:

1. **Deterministic Canonicalization (`pf-ev-v2`)** — Every event is serialized using RFC 8785 (JCS) before hashing.
2. **SHA-256 Hash Chaining & Merkle Roots** — Each event links cryptographically to `prevHash`, and full executions commit to a domain-separated SHA-256 Merkle root.
3. **Ed25519 Signed Commitments (`pf-commit-v1`)** — Optional persistent server-side signing proves commitment origin and detects tail truncation and full-chain rewrites.
4. **Portable Proof Artifacts** — Export redacted Proof Passports (`pf-passport-v1`) and Proof Bundles (`pf-bundle-v1`) verifiable offline in the browser or with the zero-dependency Python verifier.

> **Important honesty boundary:** Cryptographic verification proves that a recorded execution log has **not been altered after it was hashed and signed**. It does **not** prove that an AI model's factual claims, reasoning, or outputs are accurate, safe, or truthful.

---

## Key Features

| Feature | Status | What It Does |
| :--- | :--- | :--- |
| **Execution Intelligence Dashboard** | Implemented | Aggregates workflow runs, event counts, verification rates, trends, agent activity, and tool metrics from real backend state. |
| **Multi-Agent Intelligence Graph** | Implemented | Interactive `@xyflow/react` visualization of agents, tool calls, handoffs, durations, and broken chain links. |
| **Execution Time Machine** | Implemented | Step-by-step historical playback (`Play/Pause`, `Prev/Next`, scrubber, `0.5x–2x`) synced to the graph — never re-executes external tools. |
| **ProofFlow Trust Score (0–100)** | Implemented | Explainable assurance score combining integrity (40), signatures (20), completeness (15), sequence consistency (15), and agent identity (10). |
| **Proof Passport (`pf-passport-v1`)** | Implemented | Redacted, shareable execution certificate with zero private keys, JSON/Markdown export, public read-only links (`?proof=<shareId>`), and revocation. |
| **Tamper Detection Lab** | Implemented | 7 isolated in-memory attack scenarios (payload edit, deletion, reordering, duplication, bad signature, timestamp drift, recomputed chain). |
| **Incident Investigation** | Implemented | Root-cause forensics separating **confirmed cryptographic violations** from **heuristic runtime anomalies**, with evidence and remediation. |
| **Anomaly Alerts** | Implemented | Rule-based anomaly detection and status triage for chain violations, repeated tool failures, unknown agents, and unlisted tools. |
| **Workflow Comparison** | Implemented | Side-by-side diff of two executions covering agent sequences, tool calls, durations, failures, trust scores, and output keys. |
| **Guided Hackathon Demo (`/demo`)** | Implemented | Interactive 3-minute 7-stage walkthrough (Launch → Graph → Verify → Time Machine → Tamper → Incident → Proof Passport → Summary) with fullscreen & timer. |
| **Irys Stateful Swarms Adapter** | Local Adapter | Typed local blackboard adapter mirroring `dl1683/irys-stateful-swarms` into real SHA-256 hash chains. **No live hosted Irys network connected.** |
| **Python SDK & Offline Verifier** | Implemented | HTTP client (`python-sdk/proofflow/`) plus zero-dependency pure-Python RFC 8785, Merkle, and RFC 8032 Ed25519 offline verifier. |
| **Audit Logs & Verification History** | Implemented | Inspect past integrity checks, export audit reports (JSON & Markdown), and verify public key registry (`/.well-known/proofflow-keys.json`). |
| **Light, Dark & System Themes** | Implemented | Centralized CSS design-token system defaulting to a crisp light theme with instant dark/system switching and anti-flash script. |

See [docs/DEMO.md](docs/DEMO.md) and [ROADMAP.md](ROADMAP.md) for usage details and planned enhancements.

---

## How ProofFlow Works

```text
Agent Event ──► RFC 8785 Canonical JSON ──► SHA-256(event + prevHash) ──► Hash Chain
                                                                              │
Auditors / SDK ◄── Proof Passport / Bundle ◄── Ed25519 Signature ◄── Merkle Root
```

1. Agents (or the Python SDK / guided demo) submit execution events to `POST /api/v1/events`.
2. ProofFlow canonicalizes each event per RFC 8785 (`pf-ev-v2`), links it to the prior event's `eventHash`, and persists it.
3. On finalization, ProofFlow computes the domain-separated SHA-256 Merkle root and signs the `pf-commit-v1` commitment using Ed25519.
4. Any auditor can verify the chain, Merkle inclusion proofs, signature, and checkpoint match via the UI, REST API, browser offline verifier, or Python CLI.

---

## System Architecture

A single Express + TypeScript server (`server.ts`) serves the built React SPA (`dist/`), REST API (`/api/v1/*`), authenticated WebSocket stream (`/ws`), health probes (`/health`, `/ready`), and public key discovery (`/.well-known/proofflow-keys.json`). PostgreSQL (via Drizzle ORM) persists data when `DATABASE_URL` or `SQL_HOST` is configured; an automatic in-memory fallback enables instant zero-setup evaluation.

Full diagrams (system architecture, execution flow, proof generation, tamper detection, Proof Passport verification, and database ER diagram) are documented in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, `@xyflow/react`, `recharts`, `lucide-react` |
| **Backend** | Node.js 22+, Express 4, TypeScript (`tsx`), WebSockets (`ws`), Zod validation |
| **Database** | PostgreSQL (via `pg` & Drizzle ORM) with automatic in-memory fallback for zero-setup demos |
| **Authentication** | Firebase Authentication (Google sign-in) + scoped API keys (`read`, `ingest`, `admin`) |
| **Cryptography** | RFC 8785 JCS (`canonicalize`), SHA-256, domain-separated Merkle trees, Ed25519 (`node:crypto` + pure-Python verifier) |
| **Python SDK** | Python 3.9+, `httpx` (HTTP client only; offline verifier uses Python stdlib only) |
| **Tooling & CI** | Docker (multi-stage non-root), Docker Compose, GitHub Actions CI, `bun.lock` |

---

## Irys Stateful Swarms Integration

- **Official Reference:** https://github.com/dl1683/irys-stateful-swarms
- **Current Mode:** **`local_adapter` (`irys-blackboard-adapter-v1`) · `liveIrysNetworkConnected: false`**
- **Transparency Note:** Upstream `dl1683/irys-stateful-swarms` does not publish an official npm or PyPI SDK. ProofFlow integrates through a decoupled local blackboard adapter (`src/server/irys-swarm-adapter.ts`) that captures multi-agent transitions (`Research → Analysis → Report Generation → Verification`) into **real** SHA-256 hash chains and Merkle commitments without fabricating live Irys network transactions.

Read the full specification in **[docs/IRYS_INTEGRATION.md](docs/IRYS_INTEGRATION.md)**.

---

## Quick Start

**Prerequisites:** Node.js `>= 20` (22 recommended), `npm` (or `bun`), optional Python `>= 3.9` for SDK/CLI verification, optional PostgreSQL 16 (zero-setup in-memory fallback works automatically).

```bash
# 1. Clone the repository
git clone https://github.com/Harikmar2005/ProofFlow.git
cd ProofFlow

# 2. Install dependencies
npm install

# 3. Copy environment template (defaults work immediately with in-memory DB)
cp .env.example .env

# 4. Start ProofFlow (frontend + API + WebSockets on port 3000)
npm run dev
```

Open **`http://localhost:3000`** for the landing page and dashboard, or **`http://localhost:3000/demo`** for the interactive 3-minute guided hackathon demo.

For PostgreSQL setup, migrations, and seeding, see **[docs/QUICKSTART.md](docs/QUICKSTART.md)**.

---

## Environment Configuration

All configuration variables are documented in **[`.env.example`](.env.example)**. Key groups:

- **Runtime:** `NODE_ENV`, `PORT`, `APP_URL`, `LOG_LEVEL`, `ALLOWED_CORS_ORIGINS`, `ALLOWED_WS_ORIGINS`
- **Database:** `DATABASE_URL` (Neon/Supabase/Render/Railway) *or* `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`
- **Signing:** `PROOFFLOW_SIGNING_PRIVATE_KEY`, `PROOFFLOW_SIGNING_KEY_ID`, `PROOFFLOW_PUBLIC_KEYS_JSON` (server-side only; never prefixed with `VITE_`)
- **Auth & AI:** `ADMIN_EMAILS`, `GEMINI_API_KEY` (optional — `/demo` requires no paid LLM key)
- **Limits:** `RATE_LIMIT_*`, `MAX_CONCURRENT_DEMO_STARTS`, `MAX_ACTIVE_DEMO_EXECUTIONS`, `DEMO_EXECUTION_TTL_HOURS`, `WS_MAX_*`

Startup validation (`src/server/env-config.ts`) fails fast on unsafe production settings without logging secret values.

---

## Python SDK Examples

Install the local SDK from source (not yet published to PyPI):

```bash
pip install -e ./python-sdk
```

Record and verify a multi-agent workflow using actual SDK methods:

```python
from proofflow import ProofFlow

with ProofFlow(api_url="http://localhost:3000", api_key="pf_your_ingest_key") as pf:
    wf = pf.create_workflow(name="Risk Audit", description="Verified multi-agent workflow")
    workflow_id = wf["workflow"]["workflowId"]

    with pf.workflow(workflow_id, prompt="Evaluate vendor compliance") as run:
        with run.agent("Research Agent", agent_id="agent-research") as research:
            research.tool_call(
                tool_name="source_lookup",
                input_payload={"query": "EU AI Act Article 12"},
                output_payload={"matches": 3},
                duration_ms=140,
            )
            research.handoff_to("Analysis Agent", reason="findings_ready")

        report = run.verify()
        print("Server verification:", report["status"])
```

Runnable example scripts in **[`examples/`](examples/)**:
- [`examples/basic_workflow.py`](examples/basic_workflow.py) — Local workflow chaining + verification (zero network required)
- [`examples/multi_agent_workflow.py`](examples/multi_agent_workflow.py) — Multi-agent handoffs with live API client option
- [`examples/verify_proof.py`](examples/verify_proof.py) — Zero-dependency offline proof bundle verification
- [`examples/tamper_detection.py`](examples/tamper_detection.py) — Non-destructive isolated tamper detection demo

See **[docs/PYTHON_SDK.md](docs/PYTHON_SDK.md)** for full documentation.

---

## API Usage Examples

```bash
# Liveness & readiness probes
curl -s http://localhost:3000/health
curl -s http://localhost:3000/ready

# Public signing key discovery (public keys only — never private keys)
curl -s http://localhost:3000/.well-known/proofflow-keys.json

# Start an isolated guided hackathon demo execution
curl -s -X POST http://localhost:3000/api/v1/hackathon-demo/start \
  -H "Content-Type: application/json" \
  -d '{"topic":"Assess auditability risks for an AI vendor review swarm"}'

# Run an isolated tamper-lab attack scenario (never mutates DB)
curl -s -X POST http://localhost:3000/api/v1/tamper-lab/run \
  -H "Content-Type: application/json" \
  -d '{"scenarioId":"modified_payload"}'
```

Complete endpoint schemas, auth requirements, WebSocket events, and error codes are documented in **[docs/API.md](docs/API.md)**.

---

## Screenshots

Manual screenshot capture instructions and planned asset paths are listed in **[docs/screenshots/README.md](docs/screenshots/README.md)**. No synthetic screenshots are included in place of real UI captures.

---

## Cryptographic Verification Model

- **Serialization:** RFC 8785 JSON Canonicalization Scheme (JCS) ensures identical byte output across JavaScript and Python.
- **Chaining (`pf-ev-v2`):** `SHA-256(JCS({ hash_version, schema_version, event_id, execution_id, sequence_index, parent_event_id, agent_id, agent_name, event_type, label, input_payload, output_payload, metadata, status, duration_ms, timestamp, prev_hash }))`.
- **Merkle Tree:** Domain-separated SHA-256 Merkle root (`0x00` leaf prefix, `0x01` internal node prefix) with per-event inclusion proofs.
- **Commitments (`pf-commit-v1`):** Ed25519 signature over `{ commitment_version, execution_id, final_event_hash, event_count, merkle_root, committed_at, key_id }`.
- **Limitations:** Cannot detect a dishonest producer fabricating data *before* hashing, compromised signing keys, or full-chain rewrites without an external pinned checkpoint/public key.

Full threat model and mathematical spec: **[docs/CRYPTOGRAPHY.md](docs/CRYPTOGRAPHY.md)**.

---

## Security Considerations

- Private keys and DB credentials remain strictly server-side (`process.env`).
- Parameterized Drizzle ORM queries, strict CORS/WS origin allowlists, single-use WebSocket tickets, per-IP rate limiting, bounded payload sizes (`256kb`), and TLS enforcement for remote databases in production.
- Public demo tamper simulations run exclusively on in-memory clones (`structuredClone`); original records are never altered.
- Read **[SECURITY.md](SECURITY.md)** for vulnerability reporting and scope.

---

## Testing

```bash
npm run typecheck      # TypeScript check (tsc --noEmit)
npm test               # 70 Node unit, crypto, security, innovation & demo tests
npm run test:python    # 6 pure-Python SDK & RFC 8032 Ed25519 tests
npm run build          # Production Vite frontend build
```

Latest verified test run results (recorded **2026-12-31**): **70/70 Node tests passed**, **6/6 Python SDK tests passed**, **`tsc --noEmit` 0 errors**, **`vite build` succeeded**. See **[docs/TESTING.md](docs/TESTING.md)**.

---

## Deployment

Production deployment options (Render + Neon PostgreSQL free tier, Google Cloud Run, Docker Compose, migrations, key rotation, and rollback) are documented in **[DEPLOYMENT.md](DEPLOYMENT.md)**.

---

## Real-World Use Cases

- **Regulated Financial & Credit Swarms:** Produce tamper-evident audit trails of automated underwriting handoffs and tool calls.
- **Enterprise AI Governance & Vendor Reviews:** Issue redacted Proof Passports showing which agents ran and verifying integrity without disclosing confidential prompts.
- **Security Incident Forensics:** Pinpoint the exact first modified event and affected downstream chain links in multi-agent pipelines.
- **Compliance Reporting:** Support record-keeping workflows aligned with EU AI Act Article 12 and NIST AI RMF traceability goals *(tooling aid — not a compliance certification)*.

---

## How ProofFlow Compares

Based on official documentation for LangSmith, Langfuse, and Arize Phoenix (verified December 2026):

| Capability | ProofFlow | LangSmith | Langfuse | Arize Phoenix |
| :--- | :--- | :--- | :--- | :--- |
| **Open Source / License** | Open-source repo (license pending owner approval) | Commercial / proprietary SaaS | MIT License (core) | Source-available (Elastic License 2.0 style) |
| **Multi-Agent Workflow Tracing** | Yes (Intelligence Graph) | Yes | Yes | Yes (OpenTelemetry / OpenInference) |
| **Historical Playback Without Re-Execution** | Yes (Execution Time Machine) | Trace inspection / replays | Trace inspection | Trace & evaluation inspection |
| **Built-in Hash Chain & Merkle Root** | **Yes (`pf-ev-v2` + SHA-256 Merkle)** | External receipts / storage layers | External hashing / blob storage | External storage immutability |
| **Built-in Ed25519 Signed Proof Artifacts** | **Yes (`pf-commit-v1` / `pf-passport-v1`)** | Via external integrations | Not built in | Not built in |
| **Zero-Dependency Offline Verifier** | **Yes (browser + pure-Python stdlib)** | No | No | No |
| **Enterprise Eval / Maturity Ecosystem** | Early hackathon release | Mature commercial ecosystem | Mature open-source ecosystem | Mature OTel/eval ecosystem |

---

## Roadmap

See **[ROADMAP.md](ROADMAP.md)** for implemented, testing, in-development, planned, and research milestones (including live Irys network anchoring when an official SDK ships).

---

## Contributing

Contributions are welcome! Please read **[CONTRIBUTING.md](CONTRIBUTING.md)** for setup, branch naming, coding standards, testing requirements, and pull request guidelines.

---

## License

**No `LICENSE` file is currently present in the repository.** The project owner has not yet approved a license selection (see recommendations for MIT vs. Apache-2.0). Do not assume license rights until a `LICENSE` file is committed by the repository owner.

---

## Maintainer

- **Repository:** https://github.com/Harikmar2005/ProofFlow
- **Hackathon:** Irys Hackathon – Hack2skill
- **Issues & Discussions:** https://github.com/Harikmar2005/ProofFlow/issues
