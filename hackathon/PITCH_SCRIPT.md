# ProofFlow Pitch Scripts

Contains two timed scripts matched to the real implemented application:
1. **3-Minute Hackathon Pitch Script** (main stage / judge slot)
2. **5-Minute Technical Presentation** (architecture & deep-dive round)

For the 30-second elevator pitch, see [`ELEVATOR_PITCH.md`](ELEVATOR_PITCH.md).  
For the 2-minute recorded video walkthrough, see [`DEMO_VIDEO_SCRIPT.md`](DEMO_VIDEO_SCRIPT.md).

---

## Part 1: 3-Minute Timed Pitch Script (~400–430 words)

**Target pace:** ~135–145 words/min (calm, clear, confident).  
**Setup:** Browser open to `/demo`, Light theme, fullscreen (`F`).

### `0:00–0:25` — Problem
> "Autonomous AI agents are no longer just answering chat prompts. They research documents, call external tools, hand off decisions across agents, and trigger real actions.
>
> Now ask a simple question: **after an incident or audit, can you prove what actually happened?**
>
> Standard AI logs live in mutable databases. Anyone with write access can alter a risk score, reorder steps, or delete an inconvenient tool call. Observability shows you what's in the log — it can't prove the log stayed intact."

### `0:25–0:45` — Solution
> "That's why we built **ProofFlow** — *Don't just trust AI. Verify it.*
>
> Traditional observability helps developers understand what happened. ProofFlow helps them **independently verify the integrity of recorded execution history** using RFC 8785 canonical JSON, SHA-256 hash chaining, domain-separated Merkle roots, and Ed25519 signatures — packaged into an open-source developer platform and zero-dependency Python verifier."

### `0:45–1:45` — Product Demonstration (`/demo`)
*[Click **`Launch Workflow`** on `/demo`]*
> "Here is ProofFlow running live. Launching this isolated four-component workflow executes Research, Analysis, Report Generation, and Verification.
>
> Every handoff renders inside our interactive Intelligence Graph and computes a real `pf-ev-v2` SHA-256 hash linking to the previous event.

*[Click **`Next: Verify`**, then **`Next: Time Machine`**]*
> All seven events pass our 12-check verification suite, with the Merkle root pinned to a signed commitment. In **Execution Time Machine**, auditors can scrub through exact historical agent states without re-running external tools that could cause side effects.

*[Click **`Next: Tamper`** → click **`Simulate Data Tampering`**]*
> Now watch an attack. On an isolated in-memory clone — never touching the database — I downgrade `risk_level` from MEDIUM to LOW. ProofFlow immediately catches the **Integrity Violation**, flags the exact broken event and downstream chain, and generates a forensic **Incident Investigation** separating confirmed cryptographic breaks from heuristic anomalies.

*[Click **`Next: Passport`** → click **`Independent Verify`**]*
> Returning to the untouched record, ProofFlow exports a redacted **Proof Passport** with zero private keys — verifiable offline in the browser or with pure Python."

### `1:45–2:15` — Technical Architecture & Irys Integration
> "A single Express and TypeScript server serves the React 19 UI, REST API, authenticated WebSockets, and public key registry — backed by PostgreSQL via Drizzle ORM with an automatic in-memory fallback.
>
> On Irys: we modeled our adapter on `dl1683/irys-stateful-swarms`' shared blackboard architecture. Because that repo has no published SDK yet, we run honestly in **`local_adapter`** mode — zero fake network calls — converting blackboard transitions into real SHA-256 hash chains behind a clean interface ready for future anchoring."

### `2:15–2:40` — Target Users & Go-To-Market
> "ProofFlow complements LangSmith, Langfuse, and Arize Phoenix rather than replacing them. Our initial focus is AI infrastructure teams, multi-agent framework builders, and enterprise teams in finance, security, and healthcare admin who need verifiable audit records.
>
> Our planned business model is open-core: keep the cryptographic engine and offline verifier free forever, then validate paid managed hosting, KMS key custody, and enterprise SLAs."

### `2:40–3:00` — Innovation & Closing
> "Let's be honest about scope: ProofFlow proves **log integrity**, not **AI factual correctness**. What it delivers today is real, tested engineering — 70 Node tests, 6 pure-Python tests, and a complete interactive demo.
>
> ProofFlow turns AI execution records into verifiable evidence. **Don't just trust AI. Verify it.** Thank you."

---

## Part 2: 5-Minute Technical Presentation Outline (~680–720 words)

### `0:00–0:45` — Motivation & Threat Model
- Frame autonomous multi-agent execution integrity separately from model evaluation/hallucination checking.
- Define threats ProofFlow catches: post-recording payload edits, timestamp/duration tampering (`pf-ev-v2`), reordering, duplication, middle deletions, tail truncation (via signed commitment `event_count` + `final_event_hash`), and full-chain rewrites (via pinned external public key / checkpoint).
- Define explicit non-goals: dishonest producers fabricating events *before* hashing, compromised software private keys (mitigated by rotation/revocation & planned KMS signer), and AI factual truthfulness.

### `0:45–1:45` — Cryptographic Pipeline Deep-Dive
- **Canonicalization:** RFC 8785 JCS (`canonicalize` in Node.js; pure-Python UTF-16BE key sort + ECMAScript number formatting in `python-sdk/proofflow/crypto.py`). Guarantees byte-for-byte parity between JS and Python.
- **Hash Chaining (`pf-ev-v2`):** Genesis `0×64`, SHA-256 over canonical envelope including `prev_hash`, `parent_event_id`, `sequence_index`, `agent_id`, `duration_ms`, `timestamp`, `input_payload`, `output_payload`, `metadata`, `status`. Backward-compatible verification of historical `pf-ev-v1` events.
- **Merkle Tree (`sha256-domain-separated-promote-v1`):** `0x00 || leaf`, `0x01 || left || right`, odd trailing node promoted unmodified (avoids duplicate-leaf collision bugs).
- **Ed25519 Signed Commitments (`pf-commit-v1`):** Signs `{ commitment_version, execution_id, final_event_hash, event_count, merkle_root, committed_at, key_id }`. Public discovery at `/.well-known/proofflow-keys.json`. Supports `active`, `rotated`, `revoked` key statuses.

### `1:45–2:45` — Live Engineering Walkthrough
- Open `/demo` and highlight:
  - `@xyflow/react` Intelligence Graph rendered from real backend events.
  - 12-check `verifyExecutionChain` logic (showing distinct statuses: `verified`, `tampered`, `invalid`, `empty`, `unsupported_version`).
  - Execution Time Machine historical playback without side effects.
  - Isolated `structuredClone` tamper simulation + `investigateExecution()` separating *confirmed cryptographic violations* from *heuristic runtime anomalies*.
  - Redacted `pf-passport-v1` (`src/server/redact.ts`) + `POST /api/v1/passport/verify`.

### `2:45–3:30` — Python SDK & Zero-Dependency Offline Verifier
- Explain lazy-imported `httpx` client (`ProofFlow(api_url=..., api_key=...)`) vs. pure-stdlib offline verifier (`python3 -m proofflow.verify <bundle.json>`).
- Highlight pure-Python **RFC 8032 Ed25519** signature verification (SPKI PEM + JWK support) — zero native or third-party crypto dependency required for auditors.
- Mention 4 runnable scripts in `examples/` and cross-language test parity (`tests/crypto-phase2b.test.ts` + `tests/test_python_crypto.py`).

### `3:30–4:15` — Backend Security, Irys Adapter & Production Readiness
- Single-server Express architecture (`server.ts`): strict CORS/WS origin allowlists, single-use 30s WebSocket tickets, SHA-256-hashed scoped API keys (`read`, `ingest`, `admin`), rate limits, bounded `256kb` JSON cap, remote DB TLS enforcement, `/health` & `/ready` probes, secret-safe structured logging.
- Honest Irys adapter (`irys-blackboard-adapter-v1`): mirrors `dl1683/irys-stateful-swarms` typed blackboard entries into real `pf-ev-v2` chains with explicit `liveIrysNetworkConnected: false`.

### `4:15–5:00` — Known Limitations, Next Steps & Q&A
- Current limitations: no live Irys network connected, software env-var signing key (KMS interface ready), no OTel ingestor yet, in-memory rate limits (Redis needed for multi-instance scale), no SOC 2 / HIPAA certification.
- Next steps: commit OSS `LICENSE`, PyPI SDK release, OpenTelemetry span bridge, external checkpoint anchoring (Irys / RFC 3161 / S3 Object Lock), cloud KMS/HSM signer.
- Invite technical judge questions.
