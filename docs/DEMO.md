# ProofFlow 3-Minute Guided Demo Guide

- **Route:** `/demo` (also linked from the top navigation **`Run Demo`** button)
- **Full Judge & Video Script:** See [`../HACKATHON_DEMO.md`](../HACKATHON_DEMO.md)
- **Requirements:** Zero paid LLM keys, zero live Irys credentials, zero database setup required (works with the built-in in-memory fallback).

---

## Quick Launch

```bash
npm install
cp .env.example .env
npm run dev
```

Open **`http://localhost:3000/demo`**, press **`F`** for fullscreen (optional), and click **`Launch Workflow`**.

---

## The 7 Interactive Stages

| Stage | Name | What You Prove |
| :---: | :--- | :--- |
| **1** | **Launch Workflow** | Starts an isolated 4-component execution (`exec-hdemo-*`) across Research, Analysis, Report Generation, and Verification. |
| **2** | **Intelligence Graph** | Live React Flow visualization of all 7 handoffs recorded via the local Irys blackboard adapter (`irys-blackboard-adapter-v1`). |
| **3** | **Cryptographic Verification** | Real 12-check `pf-ev-v2` verification, RFC 8785 hashes, contiguous sequence, Merkle root, and Ed25519 signature status (`ephemeral_demo_key` if no persistent server key is configured). |
| **4** | **Execution Time Machine** | Step-by-step historical playback (`Play/Pause`, `Prev/Next`, scrubber, `0.5x–2x`) synced with the graph — never re-executes external tools. |
| **5** | **Simulate Integrity Violation** | Runs tampering strictly on an in-memory clone (`structuredClone`) and catches hash mismatch, Merkle mismatch, and broken downstream links without touching stored data. |
| **6** | **Incident Investigation** | Generates a forensic report pinpointing the first inconsistent event, affected downstream chain, and remediation — separating confirmed cryptographic violations from heuristic anomalies. |
| **7** | **Proof Passport** | Returns to the unmodified record, exports a redacted `pf-passport-v1` JSON/Markdown certificate (zero private keys), and runs independent verification. |

## Honesty Disclosures Shown in Demo Mode

- **Irys Status:** `local_adapter` (`liveIrysNetworkConnected: false`) — no fabricated network transactions.
- **Signing Key:** Uses `PROOFFLOW_SIGNING_PRIVATE_KEY` (`trusted_registry`) when set, or an in-memory ephemeral key explicitly labeled `ephemeral_demo_key`.
- **Verification Boundary:** Proves **recorded log integrity**, not the factual accuracy of AI outputs.

## Resetting Between Runs

Click **`Reset`** inside `/demo` to clear tamper simulation state or start a fresh isolated `exec-hdemo-*` run.
