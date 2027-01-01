# ProofFlow Roadmap

This roadmap clearly distinguishes **what works today** from **what is planned next**.

## Implemented and Verified
- **Execution Intelligence Dashboard** — Live metrics, period trends, activity charts, agent breakdown, and tool statistics.
- **Multi-Agent Intelligence Graph** — Interactive `@xyflow/react` workflow graph with handoff and integrity indicators.
- **Execution Time Machine** — Step-by-step historical playback (`Play/Pause`, `Prev/Next`, scrubber, `0.5x–2x`) without re-executing external tools.
- **Cryptographic Proof Engine** — RFC 8785 canonical JSON (`pf-ev-v2`), SHA-256 hash chaining, domain-separated Merkle roots, Ed25519 commitments (`pf-commit-v1`), and public key discovery (`/.well-known/proofflow-keys.json`).
- **Trust Center & Trust Score (0–100)** — Explainable scoring across integrity, signature, completeness, sequence, and agent identity.
- **Proof Passport (`pf-passport-v1`)** — Redacted portable certificate, JSON & Markdown export, independent verification, and revocable public proof links (`?proof=<shareId>`).
- **Tamper Detection Lab** — 7 isolated in-memory attack scenarios including recomputed-chain trust-boundary test.
- **Incident Investigation & Anomaly Alerts** — Forensic root-cause reports separating confirmed cryptographic violations from heuristic anomalies.
- **Workflow Comparison** — Side-by-side comparison of agent sequences, tool calls, durations, failures, and outputs.
- **Guided 3-Minute Hackathon Demo (`/demo`)** — 7-stage interactive presentation mode with fullscreen, timer, auto-advance, polling fallback, and isolated reset.
- **Python SDK & Zero-Dep Offline Verifier** — HTTP client plus pure-Python RFC 8785, Merkle, and RFC 8032 Ed25519 verifier.
- **Production Readiness Foundation** — `DATABASE_URL` + Cloud SQL support, startup env validation, `/health` & `/ready`, rate limits, demo TTL pruning, Dockerfile, Docker Compose, GitHub Actions CI, Light/Dark/System themes.

## Implemented (Requires Further Real-World Testing)
- **Live PostgreSQL Deployment** — Drizzle schema, migrations, and SSL pooling are implemented; end-to-end soak testing against hosted Neon/Cloud SQL production instances is pending user approval.
- **Live Gemini Multi-Agent Runs** — Server-side Gemini provider adapter is wired and fails cleanly with `503` when `GEMINI_API_KEY` is unset; load testing under sustained live LLM traffic is pending.
- **Multi-Instance Rate Limiting** — Pluggable `RateLimitStore` interface exists (`src/middleware/rate-limit.ts`), currently using the in-memory store.

## In Development / Pending Approval
- **Open-Source License Selection** — Awaiting owner decision between MIT and Apache-2.0 before adding a root `LICENSE` file.
- **Public Production Hosting** — Ready to deploy via `DEPLOYMENT.md` (Render + Neon or Cloud Run + Neon) upon owner approval.
- **Manual UI Screenshots** — Capture list documented in `docs/screenshots/README.md`.

## Planned
- **Live Irys Network Anchoring** — Replace/augment `irys-blackboard-adapter-v1` with real Irys datachain anchoring once an official SDK for `irys-stateful-swarms` is available.
- **Agent Framework Integrations** — Drop-in callback/middleware adapters for LangGraph, CrewAI, AutoGen, and OpenTelemetry spans.
- **External Timestamp Anchoring** — Optional RFC 3161 TSA or public transparency-log checkpoint pinning.
- **Redis-Backed Rate Limit & Ticket Store** — Shared store for horizontally scaled WebSocket and API replicas.
- **Compliance Export Profiles** — Structured export templates mapped to EU AI Act Article 12 and NIST AI RMF review checklists.

## Long-Term Research
- **Zero-Knowledge Selective Disclosure** — Prove execution invariants over redacted payloads without revealing proprietary prompts.
- **Distributed Witness Quorum** — Multi-party co-signing of execution Merkle roots to reduce single-key trust assumptions.
- **Hardware / KMS Signer Plugins** — Native AWS KMS, GCP Cloud KMS, and HSM implementations of the `CommitmentSigner` interface (`src/server/signing.ts`).
