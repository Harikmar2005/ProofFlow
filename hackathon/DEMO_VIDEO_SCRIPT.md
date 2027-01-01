# ProofFlow — 2-Minute Demo Video Script

**Target Length:** ~2:00 (120 seconds)  
**Resolution:** `1440×900` or `1920×1080`, Light theme, browser zoom `100%`–`110%`, OS notifications muted.  
**Source:** Record **real** screen capture of the running ProofFlow app (`npm run dev` → `http://localhost:3000`). **No synthetic footage or fake overlays.**

*(See also [`../HACKATHON_DEMO.md`](../HACKATHON_DEMO.md) for pre-demo checklists and live-stage notes.)*

---

| Timestamp | Section | On-Screen Action | Narration (Voiceover) |
| :--- | :--- | :--- | :--- |
| **0:00–0:15** | **Opening Problem** | Start on the **ProofFlow Landing Page** showing the tagline *"Don't just trust AI. Verify it."* Then click **`Run Demo`** to open **`/demo`**. | *"Autonomous AI agents make multi-step decisions and call external tools — yet their logs live in editable databases. If a record changes after the fact, how would you prove it? Meet ProofFlow: Don't just trust AI. Verify it."* |
| **0:15–0:28** | **Dashboard / Context** | Briefly show `/demo` header (`Local Demo Mode · Deterministic Irys Adapter`), or quick 2-second flash of the **Execution Intelligence Dashboard** before returning to `/demo`. | *"ProofFlow pairs clean multi-agent observability with built-in cryptographic integrity. Here in our isolated guided demo — requiring zero paid LLM keys — let's launch a real 4-agent workflow."* |
| **0:28–0:44** | **Multi-Agent Workflow & Irys Adapter** | Click **`Launch Workflow`**. Watch the React Flow **Intelligence Graph** populate all 7 events (`Research → Analysis → Report Generation → Verification`). | *"These seven events run through our local Irys blackboard adapter, modeled on `dl1683/irys-stateful-swarms`. We clearly label it local adapter mode — zero fake network calls — and every step computes a real RFC 8785 canonical SHA-256 hash linking back to the previous event."* |
| **0:44–0:58** | **Cryptographic Verification** | Click **`Next: Verify`**. Click Step #4 (`Risk Assessment Generated`) to highlight `prevHash`, `eventHash`, and JSON payload. | *"Every check passes: contiguous sequence, valid hash chain, domain-separated Merkle root, and Ed25519 commitment signature. Remember: cryptography proves the log wasn't modified — not that an AI's factual claims are right."* |
| **0:58–1:12** | **Execution Time Machine** | Click **`Next: Time Machine`**. Scrub slider across 2–3 agent handoffs (or press Play at `1.5x`). | *"With Execution Time Machine, auditors replay exact recorded agent states and handoffs synced with the graph — without dangerously re-running external tools."* |
| **1:12–1:32** | **Tamper Detection & Forensics** | Click **`Next: Tamper`** → click **`Simulate Data Tampering`** (`risk_level` MEDIUM → LOW on an isolated clone). Pause 2s on red **`Integrity Violation Detected`**. Click **`Next: Incident`**. | *"Now watch what happens if someone silently downgrades a MEDIUM risk gate to LOW. Inside an isolated clone — never touching the database — ProofFlow catches the hash mismatch, flags every downstream link, and generates a forensic incident report separating confirmed cryptographic breaks from heuristic anomalies."* |
| **1:32–1:50** | **Proof Passport & Offline Verify** | Click **`Next: Passport`** → click **`Independent Verify`** → show `VERIFIED` + fingerprint → briefly click **`Download JSON`**. | *"Back on the untouched record, ProofFlow exports a redacted Proof Passport with zero private keys — independently verifiable in the browser or with our zero-dependency Python CLI."* |
| **1:50–2:00** | **Close** | Click **`Finish Demo`** showing the completion summary and GitHub link (`github.com/Harikmar2005/ProofFlow`). | *"ProofFlow turns AI execution records into verifiable evidence. Explore the open-source repo on GitHub. Don't just trust AI. Verify it."* |

---

## Recording Tips
- Do one full dry-run first and click **`Reset`** so the state starts clean.
- Pause 1–2 seconds on the **Tamper hash diff** and **`VERIFIED` Proof Passport** cards so viewers can read them easily.
- Optional terminal insert (3 seconds at 1:45): run `PYTHONPATH=python-sdk python3 examples/tamper_detection.py` in a clean light terminal window to show zero-dependency Python parity.
- Keep audio crisp; trim dead pauses to stay at `1:55–2:05`.
