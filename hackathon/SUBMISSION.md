# ProofFlow — Hack2skill Submission Content

> **Portal:** https://hack2skill.com/event/irys_hackathon/ *(IRYS "Prove & Build" / Irys AI Olympiad)*  
> **Status:** Draft ready for review — **NOT submitted externally.** Fill `[PLACEHOLDER]` fields before submitting.

---

## Quick Portal Fields

- **Project Title:** ProofFlow
- **Tagline:** Don't just trust AI. Verify it.
- **One-Line Pitch:** Open-source AI execution observability and cryptographic verification infrastructure that turns multi-agent workflow logs into tamper-evident, offline-verifiable proof artifacts.
- **GitHub Repository:** `https://github.com/Harikmar2005/ProofFlow`
- **Live Demo URL:** `[PLACEHOLDER — deploy via DEPLOYMENT.md, or link shared preview URL after owner confirmation]`
- **Demo Video URL:** `[PLACEHOLDER — record 2-minute video using hackathon/DEMO_VIDEO_SCRIPT.md]`
- **Pitch Deck URL:** `[PLACEHOLDER — export hackathon/PITCH_DECK.md to PDF/Slides]`
- **Track Fit:** Building Applications / Open Source & Creation *(confirm exact track label in active Hack2skill dashboard)*

### Team Information Placeholders
- **Team Name:** `[TEAM_NAME]`
- **Lead / Member 1:** `[FULL_NAME]` — `[ROLE]` — `[EMAIL]` — `[GITHUB_URL]` — `[LINKEDIN_URL]`
- **Member 2 (if applicable):** `[FULL_NAME]` — `[ROLE]` — `[EMAIL]` — `[GITHUB_URL]` — `[LINKEDIN_URL]`

---

## Short Description (Under 280 Characters)
ProofFlow is an open-source AI execution observability and verification platform. It records multi-agent workflows as RFC 8785 SHA-256 hash chains with Merkle roots and Ed25519 signatures — letting anyone replay runs, detect tampering, and verify Proof Passports offline.

---

## Detailed Description (Portal Body)

### Problem Statement
Modern multi-agent AI workflows research data, invoke external tools, hand off state across specialized agents, and generate high-stakes recommendations. Standard observability logs stored in mutable databases can be silently edited, reordered, or deleted after the fact. When an incident or audit happens, teams struggle to reconstruct exact agent state without dangerously re-running side-effecting tools — and cannot give external reviewers independently verifiable evidence that the recorded log remained intact.

### Proposed Solution
**ProofFlow** bridges AI observability and cryptographic auditability:
*"Traditional observability helps developers understand what happened. ProofFlow helps developers independently verify the integrity of recorded execution history."*

Every recorded event is canonicalized with **RFC 8785 (JCS)**, hashed with **SHA-256** (`pf-ev-v2`) linking to `prev_hash`, rolled up into a **domain-separated SHA-256 Merkle root**, and optionally signed with **Ed25519** (`pf-commit-v1`). ProofFlow pairs that integrity engine with an enterprise-grade developer UI, a Python SDK, and a **zero-dependency pure-Python offline verifier**.

> **Honesty boundary:** Cryptographic verification proves that a recorded execution log has **not been altered after it was hashed and signed**. It does **not** prove that an AI model's factual claims, reasoning, or outputs are accurate, safe, or truthful.

### Key Implemented Features
1. **Multi-Agent Execution Tracking & Intelligence Graph:** Interactive `@xyflow/react` graph visualizing agents, tools, handoffs, durations, and broken chain links.
2. **Execution Time Machine:** Step-by-step historical playback (`Play/Pause`, `Prev/Next`, scrubber, `0.5x–2x`) synced with the graph — never re-executes external tools.
3. **Cryptographic Verification Engine (`pf-ev-v2`):** 12-check chain validation, Merkle inclusion proofs, Ed25519 commitment verification, key rotation/revocation registry (`/.well-known/proofflow-keys.json`).
4. **Tamper Detection Lab:** 7 isolated in-memory attack scenarios (payload edit, deletion, reordering, duplication, bad signature, timestamp drift, recomputed chain) — original DB records are never mutated.
5. **Incident Investigation:** Root-cause forensics separating **confirmed cryptographic violations** from **heuristic runtime anomalies**.
6. **Portable Proof Passport (`pf-passport-v1`):** Redacted, shareable certificate with zero private keys, Trust Score (0–100), JSON/Markdown export, public read-only links, and revocation.
7. **Workflow Comparison:** Side-by-side diff of two executions covering sequences, tools, durations, failures, and trust scores.
8. **Python SDK & Zero-Dependency Offline Verifier:** Recording client (`httpx`) plus pure-Python stdlib RFC 8785, Merkle, and RFC 8032 Ed25519 CLI verifier.
9. **Guided 3-Minute Demo (`/demo`):** Self-contained interactive walkthrough requiring zero paid LLM keys or database setup.

### Innovation (Three Signature Features)
1. **Execution Time Machine** — Pure historical state reconstruction synced visually with the multi-agent graph without triggering dangerous external tool side effects.
2. **Cryptographic Tamper Detection** — First-class RFC 8785 + SHA-256 + Merkle + Ed25519 verification paired with isolated attack simulations and automated forensic reporting.
3. **Portable Proof Passport (`pf-passport-v1`)** — Secret-redacted execution proof artifacts verifiable offline in the browser or via Python stdlib with zero vendor login.

### Irys Integration (Honest Status)
- **Reference Repository:** `https://github.com/dl1683/irys-stateful-swarms`
- **Actual Mode:** **`local_adapter` (`irys-blackboard-adapter-v1`) · `liveIrysNetworkConnected: false`**
- Because upstream `dl1683/irys-stateful-swarms` does not publish an official npm or PyPI client SDK, ProofFlow does **not** fabricate live network transactions or claim an official partnership. Instead, `src/server/irys-swarm-adapter.ts` implements a clean, decoupled local blackboard adapter mapping stateful swarm transitions (`input`, `observation`, `analysis`, `handoff`, `synthesis`, `calculation`) into **real** canonical `pf-ev-v2` SHA-256 hash-chained records. The adapter boundary allows plugging in live Irys network anchoring later without altering core verification logic.

### Technology Stack
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, `@xyflow/react`, `recharts`, `lucide-react`
- **Backend:** Node.js 22+, Express 4, TypeScript (`tsx`), WebSockets (`ws`), Zod
- **Database:** PostgreSQL (Drizzle ORM + migrations) with automatic in-memory fallback
- **Auth & Security:** Firebase Authentication (Google Sign-In), SHA-256-hashed scoped API keys (`read`, `ingest`, `admin`), single-use WS tickets, CORS/WS origin allowlists, rate limits, secret redaction
- **Cryptography:** RFC 8785 JCS (`canonicalize`), SHA-256, domain-separated Merkle trees, Ed25519 (`node:crypto` + pure-Python RFC 8032 verifier)
- **SDK & DevOps:** Python 3.9+ SDK, Docker (multi-stage non-root), Docker Compose, GitHub Actions CI

### Real-World Impact & Target Audience
- **Primary Users:** AI application developers, multi-agent framework authors, AI infrastructure teams, and enterprise AI engineering teams.
- **Secondary Users:** Cybersecurity, financial services, healthcare admin tech, internal audit/GRC teams, and AI research labs.
- **Use Cases:** Enterprise agent audit trails, AI-assisted risk decision review, security investigation log integrity, redacted healthcare admin provenance, and multi-agent platform proof exports.

### Business Model (Proposed — Unvalidated)
Open-core model: **Community** (self-hosted OSS, `$0`, full crypto/verifier intact), **Developer Cloud** (planned managed hosting/retention/team collaboration), and **Enterprise** (planned KMS/HSM signer integration, SSO/SCIM, private VPC, SLAs). Currently pre-revenue with zero paying customers.

### Future Roadmap
1. Publish Python SDK to PyPI and commit owner-approved OSS `LICENSE` (MIT vs. Apache-2.0).
2. Add OpenTelemetry (OTel) ingestion adapter to complement LangSmith, Langfuse, and Arize Phoenix.
3. Add optional external checkpoint anchoring (live Irys when official SDK ships, plus S3 Object Lock / RFC 3161).
4. Add cloud KMS/HSM signer implementation behind the existing `CommitmentSigner` interface.

### Verification Snapshot (Self-Reported, 2026-12-31)
- `npm run typecheck` (`tsc --noEmit`): 0 errors
- `npm test`: 70/70 passed (23 suites)
- `npm run test:python`: 6/6 passed
- `examples/*.py`: 4/4 runnable offline scripts passed
- `npm run build` (`vite build`): succeeded
