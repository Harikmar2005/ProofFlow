# ProofFlow — LinkedIn Launch Post Drafts

> **Status:** Drafts ready for owner review — **NOT published externally.** Replace `[LIVE_DEMO_URL]` and `[VIDEO_URL]` before posting.

---

## Post 1: Project Launch Announcement

Autonomous AI agents are moving fast — researching data, calling APIs, handing off tasks, and making recommendations.

Yet most AI logs still sit in mutable databases. If a single field changes after an incident or audit, how do you actually prove what happened?

That's why I built **ProofFlow** for the Irys Hackathon (Hack2skill): **Don't just trust AI. Verify it.**

Traditional observability helps developers understand *what happened*. ProofFlow helps them **independently verify the integrity of recorded execution history**.

What's actually implemented and working today:
- Multi-agent Intelligence Graph (`@xyflow/react`) tracking tool calls & handoffs
- **Execution Time Machine** — step-by-step historical playback without re-running external tools
- **RFC 8785 + SHA-256 (`pf-ev-v2`) hash chaining**, domain-separated Merkle roots, and **Ed25519 signed commitments (`pf-commit-v1`)**
- Isolated **Tamper Detection Lab** (7 attack scenarios running strictly on clones) + forensic **Incident Investigation**
- Redacted **Proof Passports (`pf-passport-v1`)** with zero private keys
- Python SDK + **zero-dependency pure-Python RFC 8032 Ed25519 offline verifier**

Honest note on scope:
- Cryptography proves **record integrity**, not **AI factual correctness**.
- Our Irys integration currently runs in honest **`local_adapter` mode** modeled on `dl1683/irys-stateful-swarms` (no official upstream SDK published yet — zero fake network calls).

GitHub: https://github.com/Harikmar2005/ProofFlow
Live Demo: `[LIVE_DEMO_URL]`
2-Min Video: `[VIDEO_URL]`

If you build multi-agent workflows, AI infra, or security tooling, I'd genuinely appreciate your candid feedback — what breaks first, what feels unnecessary, and what would make this useful in production?

#AIAgents #AIObservability #OpenSource #Cryptography #AIEngineering #Irys #Hack2skill

---

## Post 2: Technical Deep-Dive — Cryptographic Execution Verification

If you want tamper-evident AI agent logs, `JSON.stringify()` + a plain hash isn't enough.

Two subtle bugs break naive approaches immediately:
1. JavaScript and Python serialize keys, Unicode order, and floats differently — breaking cross-language verification.
2. Hash chains alone don't stop tail truncation or full-chain rewrites if an attacker has database write access.

Here's how we solved both in **ProofFlow** (open-source, verified across Node.js and pure Python):

1. **RFC 8785 Canonical JSON (JCS):** Both Node (`canonicalize`) and pure Python (`python-sdk/proofflow/crypto.py`, UTF-16BE key sort + ECMAScript number formatting) emit identical UTF-8 bytes before hashing.
2. **Versioned Hash Chaining (`pf-ev-v2`):** SHA-256 binds payloads, metadata, `duration_ms`, ISO-8601 timestamp, `parent_event_id`, `sequence_index`, and `prev_hash`.
3. **Domain-Separated Merkle Tree:** `0x00 || leaf`, `0x01 || left || right`, promoting odd trailing nodes unmodified (no duplicate-leaf ambiguity).
4. **Ed25519 Signed Commitments (`pf-commit-v1`):** Signs `{ execution_id, final_event_hash, event_count, merkle_root, committed_at, key_id }`. Public keys live at `/.well-known/proofflow-keys.json`.
5. **Zero-Dependency Offline Verifier:** Auditors verify exported `pf-bundle-v1` files using **only the Python 3.9+ standard library** (pure-Python RFC 8032 Ed25519).

What it *cannot* do: detect a dishonest agent fabricating data *before* hashing, or prove an LLM's output is factually true. Knowing the threat-model boundary matters.

Full spec + runnable Python examples:
https://github.com/Harikmar2005/ProofFlow

Would love security engineers and cryptographers to poke holes in the design!

#Cryptography #Ed25519 #RFC8785 #AISecurity #OpenSource #Python #DistributedSystems

---

## Post 3: Hackathon Journey & Product Demonstration

Building an AI observability tool for the Irys Hackathon (Hack2skill) taught me a simple lesson: **transparency beats hype.**

Instead of adding fake blockchain animations or claiming live network integrations that don't exist yet, I focused on shipping verifiable engineering in **ProofFlow**:

- A 7-stage interactive **`/demo`** that runs with zero paid LLM keys
- An **Execution Time Machine** that reconstructs agent history without triggering external side effects
- A **local Irys blackboard adapter** modeled honestly on `dl1683/irys-stateful-swarms` (`liveIrysNetworkConnected: false`)
- Real **70/70 Node tests** + **6/6 pure-Python crypto parity tests** + 4 runnable offline examples

Watch the 2-minute walkthrough here: `[VIDEO_URL]`
Explore the code: https://github.com/Harikmar2005/ProofFlow
Try the demo: `[LIVE_DEMO_URL]`

Next up: approving our OSS license (MIT vs. Apache-2.0), publishing the Python SDK to PyPI, and building an OpenTelemetry span bridge so teams can use ProofFlow right alongside LangSmith, Langfuse, or Arize Phoenix.

If you test the repo, open an issue with your honest critique — good or bad!

#BuildInPublic #Hackathon #AIAgents #OpenSource #SoftwareEngineering #Irys #Hack2skill
