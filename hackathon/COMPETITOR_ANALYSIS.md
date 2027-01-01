# ProofFlow Competitor Analysis

> **Core positioning:** *"Traditional observability helps developers understand what happened. ProofFlow helps developers independently verify the integrity of recorded execution history."*

This analysis compares ProofFlow against established AI observability platforms using publicly accessible official documentation and search verification (verified January 2027). Where a capability could not be verified from official documentation, it is marked **Unverified** rather than assumed absent.

---

## 1. Platform Comparison Matrix

| Capability | ProofFlow | LangSmith (LangChain) | Langfuse | Arize Phoenix | AgentOps | Helicone | Braintrust |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Primary Focus** | Verifiable execution provenance & observability | Tracing, evals, & LangGraph workflows | Open-source LLM observability, prompts, & evals | OTel/OpenInference tracing & evals | Multi-agent session tracing & replay | LLM proxy/gateway logging, cost, & caching | Enterprise AI quality, evals, & CI/CD |
| **Open-Source / License** | Open-source repo *(no `LICENSE` file yet — MIT vs. Apache-2.0 pending owner approval)* | SDK MIT; **backend proprietary** (commercial key for self-hosting) | **MIT License** core; commercial license for `ee/` governance features | **Elastic License 2.0 (ELv2)** source-available (prohibits offering as a managed service) | Open-source client tracing components; full backend licensing **Unverified** | Open-source gateway/proxy components *(maintenance context shifted after Mintlify acquisition)* | **Proprietary / closed-source** core |
| **AI Workflow Tracing** | Yes (REST API + Python SDK) | Yes | Yes | Yes (OpenTelemetry / OpenInference) | Yes | Yes (proxy-level) | Yes |
| **Multi-Agent Observability** | Yes (`@xyflow/react` Intelligence Graph + handoffs) | Yes (strong LangGraph support) | Yes (nested spans/observations) | Yes (OTel span trees) | Yes (agent/tool focus) | Limited to request/gateway logs; multi-agent graph **Unverified** | Yes (trace/eval focus) |
| **Execution History / Replay** | Yes (**Execution Time Machine** — pure historical playback, never re-executes tools) | Trace inspection & playground reruns | Trace inspection & prompt playground | Trace & evaluation inspection | Session replays | Request log inspection | Trace & dataset inspection |
| **Evaluation Capabilities** | **Not built in** (focuses on integrity & forensics, not LLM-as-judge evals) | Yes (mature online/offline evals) | Yes (scores, datasets, LLM-as-judge) | Yes (mature eval library) | **Unverified** | Basic logging/caching; eval depth **Unverified** | Yes (mature CI/CD eval platform) |
| **Built-in Cryptographic Hash Chain** | **Yes** (RFC 8785 JCS + SHA-256 `pf-ev-v2` + Merkle root) | Not built into default OSS/core docs | Not built into default OSS ingestion (`ee/` offers traditional DB audit logs) | Not built into default OSS ingestion | Not built into default docs | Not built into default docs | Not built into default docs |
| **Portable Proof Artifacts** | **Yes** (`pf-bundle-v1`, redacted `pf-passport-v1`, JSON/Markdown export) | Export formats (e.g. Parquet/CSV); cryptographic bundle **Unverified** | CSV/JSON/blob exports; cryptographic bundle **Unverified** | JSONL/CSV CLI exports; cryptographic bundle **Unverified** | **Unverified** | **Unverified** | **Unverified** |
| **Independent Offline Verification** | **Yes** (browser verifier + zero-dependency pure-Python RFC 8032 Ed25519 CLI) | No documented standalone offline verifier | No documented standalone offline verifier | No documented standalone offline verifier | **Unverified** | **Unverified** | **Unverified** |
| **Deployment Flexibility** | Single Express + Postgres server (or zero-setup in-memory), Docker Compose | SaaS default; self-hosted requires Enterprise license | Self-hostable MIT core + managed cloud | Free self-host (ELv2); commercial Arize AX cloud | Cloud + SDK; full self-host terms **Unverified** | Self-hostable proxy + cloud | Managed commercial platform |
| **Developer Experience & Maturity** | **Early hackathon release** (lightweight Python SDK, `/demo` sandbox) | **Very mature** ecosystem, docs, & integrations | **Very mature** OSS community & docs | **Very mature** OTel ecosystem | Mature agent SDK focus | Lightweight drop-in proxy DX | Mature enterprise eval UX |

---

## 2. Public Pricing Reference Points (Context Only)

Publicly listed pricing observed in January 2027 (used solely to ground ProofFlow's *proposed, unvalidated* pricing hypothesis in [BUSINESS_MODEL.md](BUSINESS_MODEL.md)):
- **LangSmith:** Developer `$0` (1 seat, 5k base traces/mo, 14-day retention), Plus `$39/seat/mo` + usage overages, Enterprise custom.
- **Langfuse:** Hobby `$0` (50k units/mo, 30-day retention, max 2 users), Core `$29/mo` (100k units/mo, 90-day retention, unlimited users), Pro `$199/mo` (100k units/mo, 3-yr retention, unlimited users), Enterprise `$2,499+/mo`.

---

## 3. Honest Assessment of Strengths & Trade-Offs

### Where ProofFlow Is Differentiated
1. **Cryptographic integrity as a first-class primitive:** RFC 8785 canonicalization, `pf-ev-v2` SHA-256 chaining, domain-separated Merkle roots (`sha256-domain-separated-promote-v1`), and Ed25519 signed commitments (`pf-commit-v1`) are built into the core schema — not bolted on via external WORM buckets.
2. **Zero-dependency independent verification:** Auditors can verify exported `pf-bundle-v1` artifacts completely offline using only the Python 3.9+ standard library (pure-Python RFC 8032 Ed25519) or the browser verifier.
3. **Forensic transparency:** Automated separation of *confirmed cryptographic violations* from *heuristic runtime anomalies*, paired with an isolated **Tamper Detection Lab** and **Execution Time Machine** that never re-runs side-effecting tools.

### Where Established Competitors Are Stronger Today
- **Mature eval ecosystems:** LangSmith, Langfuse, Braintrust, and Arize Phoenix have years of investment in LLM-as-judge evals, dataset versioning, prompt playgrounds, and CI/CD regression suites.
- **Framework breadth & OpenTelemetry scale:** Competitors natively ingest high-volume OTel traces across dozens of frameworks with ClickHouse-scale analytics.
- **Compliance certifications:** Commercial clouds (Langfuse Cloud, Arize AX, LangSmith Enterprise) hold SOC 2 / ISO 27001 / HIPAA-ready deployments; ProofFlow has **no** external security certifications today.

---

## 4. Complementary Positioning (Not Rip-and-Replace)

ProofFlow does **not** need to replace LangSmith, Langfuse, or Arize Phoenix to win adoption. Teams can:
- Keep **LangSmith / Langfuse / Phoenix** for prompt engineering, token cost analytics, latency profiling, and quality evaluations.
- Route **high-stakes multi-agent state transitions, handoffs, approvals, and tool executions** into **ProofFlow** to produce tamper-evident hash chains, signed commitments, and redacted **Proof Passports** for security, internal audit, or external partners.

Long term, ProofFlow plans to explore an **OpenTelemetry / span export adapter** so teams can verify existing traces without rewriting instrumentation. *(Planned — not yet implemented.)*
