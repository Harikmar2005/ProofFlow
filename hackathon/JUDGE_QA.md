# ProofFlow — Judge Questions & Accurate Answers (26 Q&As)

Every answer below reflects ProofFlow's **actual implemented code**. Where something is simulated, local-adapter-only, or planned, that status is stated plainly.

---

### 1. What problem does ProofFlow solve?
Autonomous multi-agent AI workflows call tools, hand off decisions, and execute actions across systems. Traditional observability logs sit in mutable databases where records can be silently edited, reordered, or deleted. ProofFlow lets teams replay recorded workflows safely and **independently verify that the execution log has not been altered after recording**.

### 2. Why is cryptographic verification necessary when we already have database logs and access controls?
Access controls help *prevent* unauthorized edits, but they cannot *prove* to an external auditor, partner, or post-incident investigator that an insider or compromised database admin did not modify a row afterward. Cryptographic chaining, Merkle roots, and Ed25519 signatures create **tamper-evident math** that can be verified offline without trusting the server operator's database.

### 3. How is ProofFlow different from LangSmith or Langfuse?
LangSmith, Langfuse, and Arize Phoenix are mature platforms built primarily for prompt engineering, token/latency tracing, and LLM evaluations. None of them build RFC 8785 hash chaining, domain-separated Merkle roots, Ed25519 signed proof bundles, and a zero-dependency pure-Python offline verifier into their default open-source core. ProofFlow is **complementary** — teams can keep their existing tracing/eval stack and use ProofFlow for tamper-evident execution provenance.

### 4. How does the hash chain work?
Each event (`pf-ev-v2`) is canonicalized using **RFC 8785 JSON Canonicalization Scheme (JCS)** so JavaScript and Python produce identical bytes, then hashed with SHA-256 over an envelope including `event_id`, `execution_id`, `sequence_index`, `parent_event_id`, `agent_id`, `agent_name`, `event_type`, `label`, `input_payload`, `output_payload`, `metadata`, `status`, `duration_ms`, `timestamp`, and `prev_hash`. Event `0` uses `64` zeros as `prev_hash`; every subsequent event binds to the prior event's `event_hash`. Legacy `pf-ev-v1` events remain verifiable for backward compatibility.

### 5. What happens if an attacker recomputes the entire hash chain?
If an execution is **unsigned** and no external checkpoint exists, an attacker with database write access *could* recompute every hash from genesis onward. That's why ProofFlow supports **Ed25519 signed commitments (`pf-commit-v1`)** binding `execution_id`, `event_count`, `final_event_hash`, `merkle_root`, `committed_at`, and `key_id`. Without the private signing key — and when the verifier checks against a pinned public key — a recomputed chain fails signature verification immediately.

### 6. How are trusted checkpoints established?
On finalization, ProofFlow persists the Merkle root, event count, final event hash, and Ed25519 signature. External reviewers should **pin the public signing key out-of-band** (fetched from `/.well-known/proofflow-keys.json` or stored independently) and retain an exported Proof Passport/Bundle fingerprint so they can detect tail truncation and full-chain rewrites. Today, external blockchain/WORM checkpoint anchoring is **planned, not yet connected**.

### 7. What happens if a signing key is compromised?
ProofFlow supports key rotation and revocation via `PROOFFLOW_PUBLIC_KEYS_JSON` (`status`: `active` | `rotated` | `revoked`). `SigningKeyRegistry.verifyCommitment` rejects signatures from revoked keys. Today, the server uses an env-resident software Ed25519 key (or `ephemeral_demo_key` when unset in demo mode); for high-assurance production, the `CommitmentSigner` interface is designed to swap in a cloud KMS or HSM signer.

### 8. Can ProofFlow prove that an AI answer is factually correct or safe?
**No.** Cryptographic verification strictly proves **record integrity** — that the log was not altered after it was hashed and signed. It does not validate factual accuracy, reasoning quality, bias, or safety of an AI model's output.

### 9. Can an agent submit fabricated execution events?
Yes — cryptography cannot stop a dishonest producer from lying *before* hashing and signing an event. ProofFlow reduces unauthorized injection risk using scoped SHA-256-hashed API keys (`read`, `ingest`, `admin`), tenant access checks, and security audit logs, but it cannot mathematically verify truth at the source.

### 10. How does ProofFlow integrate with Irys?
We modeled our blackboard adapter (`src/server/irys-swarm-adapter.ts`, `irys-blackboard-adapter-v1`) directly on **`dl1683/irys-stateful-swarms`** — mapping typed entries (`input`, `observation`, `analysis`, `gap`, `strategy`, `handoff`, `synthesis`, `calculation`) and `parentEntryIds` into real `pf-ev-v2` SHA-256 hash-chained records. Because upstream `dl1683/irys-stateful-swarms` has no published npm or PyPI SDK, we explicitly run in **`local_adapter`** mode (`liveIrysNetworkConnected: false`) with zero fabricated network transactions.

### 11. What is actually running live right now?
The entire full-stack application runs live: React 19 UI, Express 4 API, authenticated WebSockets (`/ws`), PostgreSQL persistence via Drizzle ORM (or automatic in-memory fallback), real RFC 8785 + SHA-256 chaining, real domain-separated Merkle trees, real Ed25519 signing/verification, Execution Time Machine, Incident Investigation, Proof Passport redaction & verification, Tamper Lab, Python SDK, and the zero-dependency pure-Python RFC 8032 verifier.

### 12. What is simulated or local-only?
1. **Irys network anchoring:** Runs strictly in `local_adapter` mode (`liveIrysNetworkConnected: false`).
2. **Guided Demo (`/demo`) workflow data:** Uses deterministic local traces (requiring no paid LLM API keys) labeled clearly in the UI.
3. **Tamper Lab / Demo tamper attacks:** Run on isolated in-memory clones (`structuredClone`) so stored database records are never corrupted.
4. **Signing key when unconfigured:** Uses an in-memory `ephemeral_demo_key` rotated on restart instead of a persistent KMS key.

### 13. How does the Execution Time Machine work?
It reads the execution's ordered recorded events from the backend and provides `Play/Pause`, `Previous/Next`, scrubber, and speed (`0.5x–2x`) controls synchronized with the `@xyflow/react` Intelligence Graph. It inspects historical agent states, inputs, outputs, handoffs, and per-step cryptographic status — **never** re-executing external tools or LLM calls.

### 14. How does independent proof verification work?
Export a `pf-bundle-v1` JSON file and run:
```bash
PYTHONPATH=python-sdk python3 -m proofflow.verify path/to/proof-bundle.json
```
It uses **only Python 3.9+ standard library** (including pure-Python RFC 8032 Ed25519 verification, RFC 8785 JCS, and Merkle proof checks) with zero server calls and zero third-party packages. A browser verifier (`src/lib/offline-verify.ts`) also runs client-side.

### 15. How does ProofFlow scale?
ProofFlow currently targets single-instance deployments with bounded HTTP timeouts (`30s/35s/65s`), `256kb` JSON caps, WebSocket caps (`200` total / `5` per user / `20` per IP), and indexed PostgreSQL tables via Drizzle ORM. Moving to high-volume multi-instance scale will require Redis-backed distributed rate limiting/ticket storage, partitioned event tables or analytical storage, and horizontal stateless API nodes.

### 16. How is sensitive data protected?
Private keys and DB credentials live strictly in server-side `process.env` (never prefixed with `VITE_`). API keys are SHA-256-hashed at rest; raw secrets are returned once at creation. Proof Passports pass through `src/server/redact.ts` to strip tokens, emails, and sensitive fields while guaranteeing zero private keys are exported. Production enforces TLS for remote databases, strict CORS/WS origin allowlists, and secret-safe structured logging.

### 17. What attacks does the Tamper Detection Lab test?
7 isolated in-memory scenarios: modified payload, deleted event, reordered events, duplicated event, invalid signature, timestamp drift, and recomputed chain without signing key. Every scenario runs on a deep clone and leaves stored data intact.

### 18. How does Incident Investigation differ from a generic error banner?
`investigateExecution()` analyzes failed verifications and anomalies together, explicitly separating **Confirmed Cryptographic Violations** (hash/link/Merkle/signature failures) from **Heuristic Runtime Anomalies** (repeated tool failures, unknown agents, unlisted tools). It reports the first broken event, responsible agent, cryptographic evidence, downstream impact, and remediation steps.

### 19. Who would use this product first?
Initial primary users are **AI application developers, multi-agent framework builders, AI infrastructure teams, and enterprise AI teams** facing security reviews around autonomous workflows. Longer-term secondary segments include cybersecurity, financial services, healthcare admin tech, internal audit/GRC, and AI research labs.

### 20. What is the business model?
A proposed, unvalidated **open-core** model:
- **Community (`$0` forever):** Self-hosted OSS with full crypto, verification, SDK, and offline CLI intact.
- **Developer Cloud *(planned)*:** Managed hosting, automated backups, persistent keys, retention, team collaboration *(hypothesis: ~$49–$99/mo Team)*.
- **Enterprise *(planned)*:** KMS/HSM signer, SSO/SCIM, private VPC, SLAs, custom integrations.
Current revenue and paying customer count: **$0 / 0**.

### 21. Why would developers adopt ProofFlow?
Zero-setup local start (`npm run dev` with automatic in-memory DB), a working 3-minute `/demo`, clean React 19 UI, a lightweight Python SDK with zero-dependency offline verification, and complementary positioning alongside LangSmith/Langfuse instead of demanding a rip-and-replace.

### 22. What is the current project maturity?
Working **early-stage open-source hackathon prototype / v1.0.0 candidate** with production-prep hardening (Dockerfile, Docker Compose, GitHub Actions CI, fail-fast env checks, `/health` & `/ready` probes, automated tests). Not yet publicly deployed at scale, no PyPI release yet, no `LICENSE` file committed yet (pending owner approval), and no external security audit or SOC 2 certification.

### 23. What are the biggest known limitations?
1. No live hosted Irys network connected (`local_adapter` only).
2. Software-resident env signing key (no cloud KMS/HSM integration implemented yet).
3. No OpenTelemetry ingestion bridge yet.
4. In-memory rate limiting and WS ticket storage (single-instance).
5. One moderate dev-only transitive dependency advisory (`esbuild <=0.24.2` in dev tooling; 0 critical/high).
6. No formal `LICENSE` file committed yet.

### 24. What would you build next after the hackathon?
1. Commit approved OSS `LICENSE` (MIT vs. Apache-2.0) and publish `proofflow` to PyPI.
2. Build an **OpenTelemetry (OTel) span adapter** so Langfuse/Phoenix users can attach ProofFlow verification with minimal effort.
3. Add pluggable **external checkpoint anchoring** (live Irys once an official SDK ships, plus RFC 3161 timestamping / S3 Object Lock).
4. Implement a cloud **KMS/HSM signer** behind the existing `CommitmentSigner` interface and Redis-backed rate limits.

### 25. How did you test the project?
- `npm run typecheck` (`tsc --noEmit`): **0 errors**
- `npm test`: **70/70 passed** (23 suites covering security, crypto, engine, hardening, audit fixes, innovation, and `/demo`)
- `npm run test:python`: **6/6 passed** (cross-language RFC 8785, Merkle, chain, and pure-Python RFC 8032 Ed25519)
- `examples/*.py`: **4/4 runnable scripts passed**
- `npm run build` (`vite build`): **succeeded**
- Internal Markdown link check: **57/57 links valid** across 23 files

### 26. What is your strongest innovation — and why should ProofFlow win?
Three things working together: **pure historical playback** (Execution Time Machine), **first-class cryptographic tamper detection** with forensic separation of confirmed vs. heuristic issues, and **portable Proof Passports** backed by a zero-dependency pure-Python RFC 8032 Ed25519 verifier. Most importantly, ProofFlow pairs real, tested cryptography with radical honesty — clearly disclosing what is local-adapter mode, what cryptography *cannot* prove, and shipping runnable code any judge can verify in under two minutes.
