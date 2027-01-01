# ProofFlow — 10-Slide Hackathon Pitch Deck

**Design Direction (Light Theme):**
- **Background:** `#FFFFFF` (cards/slides), `#F8FAFC` (subtle canvas)
- **Primary Text:** `#0F172A` · **Secondary Text:** `#475569` · **Border:** `#E2E8F0`
- **Primary Accent:** `#4F46E5` (Indigo) · **Verified:** `#16A34A` · **Tampered:** `#DC2626` · **Honest Local Adapter:** `#D97706`
- **Typography:** Clean sans-serif headings (e.g., Inter), monospace (`JetBrains Mono`) strictly for hashes and IDs. Minimal text per slide; generous whitespace.
- **Visual Assets:** Capture real UI PNGs using [`../docs/screenshots/README.md`](../docs/screenshots/README.md) — **do not insert fake mockups or fabricated metrics.**

*(Note: No automated PPTX generator is available in this environment; import this Markdown structure directly into Google Slides, Pitch, Figma, or PowerPoint.)*

---

## Slide 1: ProofFlow
**On-Slide Content:**
- **ProofFlow**
- *Don't just trust AI. Verify it.*
- Open-source AI execution observability and cryptographic verification infrastructure.
- **Event:** Irys Hackathon – Hack2skill
- **Team:** `[TEAM_NAME]` · `github.com/Harikmar2005/ProofFlow`

**Visual Layout:** Centered white cover slide, thin indigo top accent bar, ProofFlow geometric mark, clean footer metadata.

**Speaker Notes (10–15s):**
> "Hi everyone — I'm presenting ProofFlow. As AI agents move from answering questions to executing multi-step workflows, our thesis is simple: *Don't just trust AI. Verify it.*"

---

## Slide 2: The Problem
**On-Slide Content:**
- **Autonomous AI executes steps. Mutable logs can't prove what happened.**
- Standard logs in mutable databases can be silently edited, reordered, or deleted.
- Multi-agent handoffs are hard to reconstruct without dangerously re-running side-effecting tools.
- Auditors and security teams lack independently verifiable evidence.
- *Crucial gap:* Observability explains **what happened** — it rarely proves **the record wasn't altered**.

**Visual Layout:** 3 clean bordered problem cards (Opaque Handoffs · Mutable Records · Audit Evidence Gap).

**Speaker Notes (20s):**
> "When a multi-agent workflow investigates risk, calls APIs, and triggers approvals, teams log events in a database. Anyone with database write access can alter an output, change a risk rating, or drop a step. Today's observability tools help you debug — they don't give an external reviewer mathematical proof that the log stayed intact."

---

## Slide 3: The Solution
**On-Slide Content:**
- **Traditional observability shows what happened. ProofFlow verifies the recorded history.**
- **1. Record (`pf-ev-v2`)** — RFC 8785 canonical JSON + SHA-256 hash chaining
- **2. Commit (`pf-commit-v1`)** — Domain-separated Merkle root + Ed25519 signature
- **3. Inspect & Replay** — Intelligence Graph + Execution Time Machine
- **4. Verify Anywhere** — Browser or zero-dependency Python CLI
- *Honesty boundary:* Proves **record integrity**, not **AI factual correctness**.

**Visual Layout:** Horizontal 4-step indigo-accented pipeline diagram with concise 1-line captions and subtle disclaimer strip at bottom.

**Speaker Notes (20s):**
> "ProofFlow turns every recorded event into a canonical RFC 8785 SHA-256 hash chain, rolls the run into a domain-separated Merkle root, and signs a commitment with Ed25519. And let's be crystal clear: cryptography proves the record wasn't modified after recording — it does not prove the AI's reasoning was factually right."

---

## Slide 4: Product Demonstration
**On-Slide Content:**
- **Live 7-Stage Guided Demo (`/demo`) — Zero Setup Required**
- `[INSERT REAL SCREENSHOT: docs/screenshots/intelligence-graph.png]`
- `[INSERT REAL SCREENSHOT: docs/screenshots/tamper-lab.png]`
- Launch 4-agent workflow → Verify 7/7 hashes → Replay in Time Machine → Simulate tamper on isolated clone → Forensic incident report → Export **Proof Passport**.

**Visual Layout:** 2-column visual split (clean verified graph left, red integrity-violation diff right) + compact 6-chip stage strip beneath.

**Speaker Notes (60s during live demo):**
> "Here is the actual app running at `/demo`. Notice the 4-component workflow flowing through our Intelligence Graph — all 7 events hash-chained and verified. In Time Machine, I can scrub every agent state without re-running external tools. Next, watch what happens when I modify `risk_level` from MEDIUM to LOW on an isolated clone: our verifier immediately flags an Integrity Violation, pinpoints the exact broken event, and generates a forensic incident report. Returning to the untouched record, I export a redacted Proof Passport anyone can verify offline."

---

## Slide 5: Technical Architecture
**On-Slide Content:**
- **Single-Server Full-Stack Architecture + Zero-Dep Offline Verifier**
- **Frontend:** React 19 · TypeScript · `@xyflow/react` · `recharts` · Tailwind CSS v4
- **Backend:** Node.js 22 · Express 4 · WebSockets (`ws` single-use tickets) · Zod
- **Storage:** PostgreSQL (Drizzle ORM + migrations) + zero-setup in-memory fallback
- **Crypto:** RFC 8785 JCS · SHA-256 (`pf-ev-v2`) · Merkle tree · Ed25519 (`node:crypto` + pure-Python RFC 8032)
- **Auth & Security:** Firebase Auth · SHA-256-hashed scoped API keys · `/.well-known/proofflow-keys.json`

**Visual Layout:** Clean layered architecture diagram (Client → API/WS → Crypto & Forensics → PostgreSQL/Fallback). Reference: `docs/ARCHITECTURE.md`.

**Speaker Notes (15–20s):**
> "Under the hood, a single Express + TypeScript server powers the REST API, authenticated WebSocket stream, public key discovery, and React UI — backed by PostgreSQL with Drizzle ORM, or automatic in-memory fallback for instant evaluation. The Python SDK includes a pure-Python RFC 8032 Ed25519 verifier with zero third-party dependencies."

---

## Slide 6: Irys Integration (Honest Mode)
**On-Slide Content:**
- **Complementing Stateful Multi-Agent Swarms**
- Reference: `github.com/dl1683/irys-stateful-swarms` (shared blackboard coordination)
- Adapter: **`irys-blackboard-adapter-v1`** (`src/server/irys-swarm-adapter.ts`)
- Maps `input`, `observation`, `analysis`, `handoff`, `synthesis`, `calculation` → **real `pf-ev-v2` SHA-256 chains**
- **Status (Honest):** `local_adapter` · `liveIrysNetworkConnected: false` *(no official upstream SDK published yet — zero fake network calls)*

**Visual Layout:** Amber honesty badge at top-right (`Local Adapter Mode`), clean blackboard-to-hash-chain flow diagram, future anchoring extension slot dashed box on right.

**Speaker Notes (15s):**
> "ProofFlow draws directly from the stateful blackboard paradigm in `dl1683/irys-stateful-swarms`. Because that research repo doesn't publish an official npm or PyPI SDK yet, we deliberately avoided faking network calls. Our decoupled `irys-blackboard-adapter-v1` converts blackboard transitions into real SHA-256 hash-chained ProofFlow events — ready to anchor externally once an official SDK ships."

---

## Slide 7: Three Signature Innovations
**On-Slide Content:**
1. **Execution Time Machine** — Pure historical playback synced with the graph (`0.5x–2x`). Zero side-effect re-execution.
2. **Cryptographic Tamper Detection** — 12-check verification + 7 isolated Tamper Lab scenarios + Incident Investigation separating *confirmed violations* from *heuristic anomalies*.
3. **Portable Proof Passport (`pf-passport-v1`)** — Secret-redacted certificate with zero private keys, 0–100 Trust Score, public share/revoke links, and offline verification.

**Visual Layout:** 3 tall, minimal columns with indigo icons and bold titles.

**Speaker Notes (15s):**
> "Three features set ProofFlow apart: Execution Time Machine for safe post-mortems, Cryptographic Tamper Detection paired with forensic root-cause reporting, and portable Proof Passports that let external reviewers verify integrity without accessing raw prompts or vendor accounts."

---

## Slide 8: Market & Competitive Positioning
**On-Slide Content:**
- **Complementary to LangSmith, Langfuse & Arize Phoenix — not rip-and-replace**
- **Primary Users:** AI app devs · Multi-agent framework authors · AI infra teams · Enterprise AI teams
- **Secondary:** Cybersecurity · Finance · Healthcare admin · Audit/GRC · Research labs
- **Demand Drivers:** Autonomous agent actions · EU AI Act Art. 12 record-keeping · NIST AI RMF
- **Verified Gap:** Mainstream OSS observability excels at tracing & evals, **not** built-in hash chains + Ed25519 signed proof bundles + zero-dep offline verification.

**Visual Layout:** Compact 4-row comparison table (ProofFlow vs LangSmith / Langfuse / Arize Phoenix) — see `hackathon/COMPETITOR_ANALYSIS.md`.

**Speaker Notes (15s):**
> "Teams don't have to abandon LangSmith, Langfuse, or Arize Phoenix. Those platforms lead in evals and prompt tooling. ProofFlow slots alongside them as the tamper-evident verification layer for high-stakes multi-agent decisions — especially as enterprise security reviews and EU AI Act Article 12 record-keeping expectations grow."

---

## Slide 9: Business Model & Go-To-Market
**On-Slide Content:**
- **Open-Core Model *(Proposed & Unvalidated — $0 revenue today)***
  - **Community (`$0` forever):** Self-hosted OSS, full hash chain, Merkle, Ed25519, SDK, offline verifier.
  - **Developer Cloud *(planned, ~$49–$99/mo Team hypothesis)*:** Managed hosting, retention, hosted keys, team links.
  - **Enterprise *(planned, custom)*:** KMS/HSM signer, SSO/SCIM, private VPC, SLAs.
- **GTM:** 1. Hackathon Launch → 2. PyPI & Framework Tutorials → 3. OTel + External Anchoring → 4. Design-Partner Pilots.

**Visual Layout:** 3 clean tier cards on left, horizontal 4-phase GTM bar on bottom.

**Speaker Notes (15s):**
> "Our proposed model is honest open-core: the crypto engine and offline verifier stay free forever. Commercial tiers target managed hosting, retention, KMS key custody, and enterprise SLAs. We start with developer adoption — PyPI, framework examples, and an OpenTelemetry bridge — before scaling into paid pilots."

---

## Slide 10: Status, Next Steps & Close
**On-Slide Content:**
- **ProofFlow — Don't just trust AI. Verify it.**
- **Verified Today:** Working full-stack app · `/demo` 7-stage walkthrough · 70/70 Node tests · 6/6 Python tests · 0 TS errors · 4 runnable examples · Docker + CI.
- **Next Steps:** Approve OSS `LICENSE` (MIT/Apache-2.0) · Live demo deployment · PyPI SDK release · OTel ingestion adapter · External checkpoint anchoring.
- **GitHub:** `github.com/Harikmar2005/ProofFlow`
- **Live Demo:** `[PLACEHOLDER — Live URL]`

**Visual Layout:** Crisp white closing slide mirroring Slide 1, verified-green status checklist, prominent GitHub link.

**Speaker Notes (10–15s):**
> "Everything you saw is real, tested, and open in the repository today — 70 Node tests, 6 Python tests, and zero fake network claims. ProofFlow turns recorded AI executions into verifiable evidence. *Don't just trust AI. Verify it.* Thank you!"
