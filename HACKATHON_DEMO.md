# ProofFlow — Hackathon Demo Kit

**Hackathon:** Irys Hackathon – Hack2skill  
**Tagline:** *Don't just trust AI. Verify it.*  
**Repository:** https://github.com/Harikmar2005/ProofFlow  
**Demo Route:** `/demo` (also accessible via the top navigation **Run Demo** button)

---

## 1. 30-Second Elevator Pitch

> "When multi-agent AI systems make decisions in finance, healthcare, or vendor review, a standard log file isn't proof—anyone with database access can silently alter an output or delete a step. **ProofFlow** turns every AI execution into a cryptographically verifiable record using RFC 8785 canonical JSON, SHA-256 hash chaining, domain-separated Merkle roots, and Ed25519 signatures. In one click, teams can replay execution history with our Time Machine, detect tampering instantly with automated root-cause investigation, and export a shareable Proof Passport that anyone can verify independently. *Don't just trust AI. Verify it.*"

---

## 2. 3-Minute Live Demo Script

**Target Duration:** ~2:45–3:00 (live elapsed timer displayed in the `/demo` header)

| Timestamp | Demo Stage | What to Click | What to Say |
| :--- | :--- | :--- | :--- |
| **0:00–0:20** | **Stage 1: Start Workflow** | Open `/demo`, press **`F`** for Fullscreen, click **`Launch Workflow`**. | *"Autonomous AI workflows make decisions every second. Can you prove what actually happened? We're launching an isolated Enterprise AI Research and Risk Analysis workflow across four components: Research, Analysis, Report Generation, and our Verification Engine."* |
| **0:20–0:45** | **Stage 2: Live Execution** | Watch the React Flow **Intelligence Graph** animate as all 7 events chain together (or click **`Reveal All Now`** if tight on time). | *"Each handoff is recorded via our local Irys blackboard adapter—honestly labeled because upstream `dl1683/irys-stateful-swarms` has no published SDK yet. Every event computes a real RFC 8785 canonical SHA-256 hash linking back to the previous step."* |
| **0:45–1:10** | **Stage 3: Cryptographic Verification** | Click **`Next: Verify`**. Click Step #4 (`Risk Assessment Generated`) to show its `prevHash`, `eventHash`, and JSON payload. | *"Here's our live verification panel: 7/7 events verified, hash chain intact, Ed25519 signature valid, sequence contiguous, and Merkle root pinned locally. Important disclaimer: cryptographic integrity proves the log wasn't modified—not that an AI's factual claims are right."* |
| **1:10–1:35** | **Stage 4: Execution Time Machine** | Click **`Next: Time Machine`**. Let playback run at `1.5x` or scrub the slider directly to Step #4. | *"With Execution Time Machine, auditors step through exact recorded agent states and handoffs synced with the graph. No external tools are ever re-executed—this is pure historical reconstruction."* |
| **1:35–2:05** | **Stage 5: Simulate Integrity Violation** | Click **`Next: Tamper`**. Leave **`Risk Level & Approval Gate`** selected and click **`Simulate Data Tampering`**. | *"Now watch what happens if an insider tries to downgrade a MEDIUM risk assessment requiring dual review to LOW / auto-approved. Inside an isolated clone—never touching the database—our real verifier runs and immediately catches **Integrity Violation Detected**. Original and recomputed hashes diverge, the Merkle root mismatches, and downstream links break."* |
| **2:05–2:30** | **Stage 6: Incident Investigation** | Click **`Next: Incident`**. Read the Plain-English Summary card and point to the **`Confirmed Cryptographic Violation`** badge. | *"ProofFlow doesn't just show a red X. `investigateExecution()` auto-generates a forensic report identifying the exact first inconsistent event, responsible agent, cryptographic evidence, downstream impact, and remediation—clearly distinguishing confirmed cryptographic violations from heuristic anomalies."* |
| **2:30–2:55** | **Stage 7: Proof Passport** | Click **`Next: Passport`**. Click **`Independent Verify`**, then **`Copy Fingerprint`** or **`Download JSON`**. | *"Finally, returning to the original unmodified execution, ProofFlow issues a portable `pf-passport-v1` certificate with zero private keys. Independent verification checks both internal consistency and the server checkpoint to catch full-chain rewrites and tail truncation."* |
| **2:55–3:05** | **Demo Complete** | Click **`Finish Demo`**. | *"ProofFlow transforms AI execution records into verifiable evidence. Don't just trust AI. Verify it."* |

---

## 3. 2-Minute Recorded Video Script

- **0:00–0:15 (Problem):** Show Landing Page tagline → switch to `/demo` in Fullscreen. Explain mutable AI logs vs verifiable execution evidence.
- **0:15–0:40 (Launch + Graph):** Click `Launch Workflow`. Narrate the 4-component React Flow graph producing 7 real SHA-256 hash-chained events via the local Irys adapter.
- **0:40–1:00 (Verify + Time Machine):** Flash Stage 3 (all 6 green checks + Merkle root) → jump to Stage 4 and scrub the Time Machine slider across 2–3 agent handoffs.
- **1:00–1:30 (Tamper + Forensics):** Click `Simulate Data Tampering` on `risk_level`. Pause 2 seconds on red **`Integrity Violation Detected`** hash diff → move to Stage 6 showing the auto-generated forensic incident card.
- **1:30–1:55 (Proof Passport + Independent Verify):** Move to Stage 7, click **`Independent Verify`** (show `VERIFIED` + checkpoint match), click **`Download JSON`**.
- **1:55–2:00 (Close):** Completion screen: *"ProofFlow transforms AI execution records into verifiable evidence. Don't just trust AI. Verify it."*

---

## 4. Step-by-Step Pre-Demo Checklist

1. Open the app in a fresh browser window using the default **Light** theme (best readability on projectors).
2. Confirm `/demo` loads cleanly and shows **`Local Demo Mode · Deterministic Irys Adapter (No Live Irys Network)`**.
3. Run one dry-run through Stage 1 → Stage 7 → **`Reset`** to warm up backend routes and verify browser fullscreen (`F`).
4. Close unrelated browser tabs and mute OS notifications.
5. Keep `npm test` green before presenting; verify GitHub link (`https://github.com/Harikmar2005/ProofFlow`) opens cleanly.
6. Set browser zoom to `100%` (or `110%` on large conference projectors).

---

## 5. Technical Architecture

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4 (centralized `pf-*` tokens supporting Light / Dark / System), `@xyflow/react` for the Intelligence Graph, `recharts` for dashboard analytics.
- **Backend:** Express + TypeScript (`server.ts`) mounting modular routes (`/api/v1/*`) and authenticated WebSocket ticket stream (`/ws`).
- **Database:** Drizzle ORM + PostgreSQL (`SQL_HOST` configured) with automatic in-memory fallback for zero-setup demos and local evaluation.
- **Demo Isolation:** `/api/v1/hackathon-demo/*` endpoints are strictly scoped to execution IDs starting with `exec-hdemo-` and `isDemo === true`. Tamper simulation runs strictly on an in-memory `structuredClone()` of stored events—original rows are never mutated. Reset deletes only the single matching `exec-hdemo-*` demo execution.
- **Verification Engine:**
  - `src/server/crypto.ts` — RFC 8785 canonical JSON + SHA-256 (`pf-ev-v2`) chain construction & verification.
  - `src/server/merkle.ts` — Domain-separated SHA-256 Merkle root computation.
  - `src/server/signing.ts` — Ed25519 asymmetric signing & key-registry verification (`pf-commit-v1`).
  - `src/server/incident-investigator.ts` — Real forensic root-cause & downstream impact analyzer.
  - `src/server/proof-passport.ts` — Redacted `pf-passport-v1` export, Markdown report formatter, and independent verifier.

---

## 6. Irys Integration Explanation (Honest Status)

- **Reference Repo:** `https://github.com/dl1683/irys-stateful-swarms`
- **Actual Status:** **`local_adapter` (`irys-blackboard-adapter-v1`) · `liveIrysNetworkConnected: false`**
- **Why:** Upstream `dl1683/irys-stateful-swarms` is a research repository without a published npm or PyPI SDK. Rather than faking live hosted network calls or fabricating transaction IDs, ProofFlow implements a typed local blackboard adapter (`src/server/irys-swarm-adapter.ts`) that mirrors the Research → Analysis → Report Generation → Verification workflow and persists every transition as real SHA-256 hash-chained ProofFlow events.
- **Production Path:** The adapter boundary is decoupled from verification logic, so connecting a live Irys datachain/network uploader only requires anchoring the committed Merkle root inside the adapter layer without changing event schemas or verification APIs.

---

## 7. Cryptographic Trust Model

1. **Event Hashing (`pf-ev-v2`):** Each event is canonicalized with RFC 8785 (JCS) and hashed via SHA-256 including `prevHash`, `sequenceIndex`, `parentEventId`, `agentName`, payloads, status, duration, and timestamp.
2. **Merkle Root:** All event hashes roll up into a domain-separated SHA-256 Merkle root.
3. **Ed25519 Commitment Signature (`pf-commit-v1`):** Signs `{ execution_id, final_event_hash, event_count, merkle_root, committed_at, key_id }`. If `PROOFFLOW_SIGNING_PRIVATE_KEY` is configured, ProofFlow labels trust as `trusted_registry`; otherwise demo runs use an in-memory ephemeral Ed25519 key explicitly labeled `ephemeral_demo_key`.
4. **Internal Consistency vs. Trusted Checkpoint:**
   - *Internal consistency* verifies that the exported Proof Passport agrees with itself.
   - *Trusted checkpoint verification* compares the passport's `merkleRoot`, `eventCount`, and `finalEventHash` against an independently stored checkpoint, preventing full-chain rewrite and tail-truncation attacks.
5. **What It Does NOT Prove:** Cryptographic integrity proves a log was not altered after recording. It does **not** verify factual accuracy of AI outputs or guarantee that an external system was truthful when emitting the event.

---

## 8. Known Limitations

- Live hosted Irys network anchoring is **not connected** in this environment (uses `irys-blackboard-adapter-v1`).
- In environments without `PROOFFLOW_SIGNING_PRIVATE_KEY`, demo signatures use an in-memory ephemeral Ed25519 key that rotates on server restart (labeled `ephemeral_demo_key`).
- In environments without PostgreSQL (`SQL_HOST`), persistence uses an in-memory store that resets when the server restarts.
- WebSocket live updates require Firebase authentication (`ws-ticket`); unauthenticated judges viewing `/demo` automatically use the built-in polling fallback.
- Fullscreen API (`F`) may be restricted inside some embedded browser iframes; the layout remains projector-readable without native fullscreen.

---

## 9. Expected Judge Q&A

- **Q: Is the tamper detection actually running cryptography, or is it scripted?**  
  **A:** It runs the real `verifyExecutionChain()`, `computeMerkleRoot()`, `verifyCommitmentSignatureWithPublicKey()`, and `investigateExecution()` functions on a cloned copy of the stored events. The red **Integrity Violation Detected** banner only renders when the verifier actually returns a non-`verified` status.
- **Q: Could an attacker just modify the event and recompute all the hashes?**  
  **A:** Yes, against an unanchored file—that's why ProofFlow explicitly separates *internal consistency* from *trusted checkpoint match* (and Ed25519 signature verification). Recomputing hashes breaks the Ed25519 signature and fails the checkpoint comparison.
- **Q: Are you really live on the Irys network?**  
  **A:** No—we disclose transparently across both the UI and code that upstream `dl1683/irys-stateful-swarms` has no published npm/PyPI SDK, so this build runs through our local blackboard adapter while generating real SHA-256 chains, Merkle roots, and Ed25519 signatures. Anchoring the Merkle root on live Irys is our next deployment integration step.
- **Q: Does ProofFlow protect confidential prompts when sharing proofs?**  
  **A:** Yes. Proof Passports (`pf-passport-v1`) redact sensitive fields, exclude private keys completely, and public proof snapshots (`?proof=<shareId>`) expose only metadata, fingerprints, and verification status.

---

## 10. Backup Demo Instructions

If Wi-Fi or live interactions fail during the pitch:
1. Run `ProofFlow` locally via `npm run dev` on port `3000` (works 100% offline with zero external LLM or Irys network dependency using the deterministic local adapter).
2. If native fullscreen is blocked, press **`Cmd/Ctrl + Shift + F`** in Chrome/Edge or use **`110%`** zoom.
3. If Stage 2 animation feels slow, click **`Reveal All Now`** immediately after launch.
4. Keep one pre-downloaded **`proofflow-passport-exec-hdemo-*.json`** and **`.md`** audit report ready to show from disk in case browser downloads are restricted.
5. As a terminal verification backup, run:
   ```bash
   npm test
   npm run test:python
   ```
   to prove all cryptographic, security, tamper-lab, and hackathon demo tests pass live.
