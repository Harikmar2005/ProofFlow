# Irys Stateful Swarms Integration

- **Upstream Reference:** https://github.com/dl1683/irys-stateful-swarms
- **Adapter Version:** `irys-blackboard-adapter-v1`
- **Source File:** `src/server/irys-swarm-adapter.ts`
- **Current Mode:** **`local_adapter` (`liveIrysNetworkConnected: false`)**

> **Transparency Notice:** ProofFlow does **not** claim an official partnership with, endorsement by, or live network connection to Irys. Upstream `dl1683/irys-stateful-swarms` is a public research repository for `ant-irys` (typed, provenance-tracked shared blackboard coordination) and does **not** publish an official npm or PyPI client SDK. This integration operates cleanly in honest local-adapter mode without fabricating hosted network transactions.

---

## 1. Why ProofFlow Integrates with Stateful Swarms

Stateful multi-agent swarms coordinate through a shared, provenance-tracked blackboard where specialized workers post observations, calculations, analyses, gaps, strategies, handoffs, and syntheses.

ProofFlow complements that coordination model by adding a **cryptographic verification layer**:
- Every blackboard entry maps to a canonical RFC 8785 `pf-ev-v2` event.
- Parent entry references (`parentEntryIds`) map to `parent_event_id` DAG links.
- Sequential transitions link via SHA-256 `prev_hash` chaining and domain-separated Merkle roots.
- Auditors can inspect handoffs visually in the Intelligence Graph, scrub them in the Execution Time Machine, test tamper scenarios safely, and export redacted Proof Passports.

---

## 2. Architecture (`irys-blackboard-adapter-v1`)

```mermaid
flowchart LR
  subgraph Blackboard["Stateful Swarm Blackboard (Local Model)"]
    B1["input\n(Research Agent)"]
    B2["observation\n(Research Agent)"]
    B3["handoff\n(Research → Analysis)"]
    B4["analysis\n(Analysis Agent)"]
    B5["handoff\n(Analysis → Report)"]
    B6["synthesis\n(Report Generation Agent)"]
    B7["calculation\n(Verification Component)"]
    B1 --> B2 --> B3 --> B4 --> B5 --> B6 --> B7
  end

  subgraph Adapter["src/server/irys-swarm-adapter.ts"]
    MAP["convertIrysBlackboardToProofFlowChain()"]
  end

  subgraph ProofFlow["ProofFlow Integrity Layer"]
    CHAIN["pf-ev-v2 SHA-256 Hash Chain"]
    VER["verifyExecutionChain()"]
    UI["Graph / Time Machine / Passport"]
  end

  Blackboard --> MAP --> CHAIN --> VER --> UI
```

Every emitted event explicitly records in `metadata`:
```json
{
  "adapter": "irys-blackboard-adapter-v1",
  "reference_repo": "https://github.com/dl1683/irys-stateful-swarms",
  "live_irys_network_connected": false,
  "blackboard_entry_kind": "analysis",
  "iteration": 2
}
```

---

## 3. Supported Blackboard Entry Kinds & Mapping

| Blackboard `kind` | ProofFlow `eventType` | Purpose |
| :--- | :--- | :--- |
| `input` | `user_request` | Initial task placed on the shared blackboard. |
| `observation` | `tool_result` | Source evidence or retrieved observations. |
| `calculation` | `tool_result` | Deterministic computation or verification check. |
| `analysis` | `agent_decision` | Structured evaluation of prior blackboard entries. |
| `gap` | `agent_decision` | Identified missing evidence or risk gap. |
| `strategy` | `agent_decision` | Planned next step for downstream agents. |
| `handoff` | `agent_handoff` | Explicit delegation (`workerAgentName → targetAgentName`). |
| `synthesis` | `final_response` | Final multi-agent report synthesis. |

---

## 4. Showcase Workflow Components

`buildIrysShowcaseTrace(executionId, topic)` produces a 7-event, 4-component local trace:
1. **Research Agent** (`agent-irys-research`): accepts task, posts observations, hands off to Analysis Agent.
2. **Analysis Agent** (`agent-irys-analysis`): evaluates provenance coverage and risk gaps, hands off to Report Generation Agent.
3. **Report Generation Agent** (`agent-irys-report`): synthesizes the audit readiness summary.
4. **Verification Component** (`agent-irys-verifier`): validates canonical `pf-ev-v2` SHA-256 chain linkage.

---

## 5. Live Mode vs. Local Adapter Mode

| Aspect | `local_adapter` (Current) | Future Live Anchoring (Planned) |
| :--- | :--- | :--- |
| **Upstream SDK** | None published by `dl1683/irys-stateful-swarms` | Awaits official SDK / stable API |
| **Event Hashing** | Real `pf-ev-v2` SHA-256 + RFC 8785 | Same `pf-ev-v2` SHA-256 + RFC 8785 |
| **Chain Verification** | Real 12-check verification | Same 12-check verification |
| **External Network Calls** | None (`liveIrysNetworkConnected: false`) | Opt-in anchoring of `merkle_root` / receipt ID |
| **API Status Field** | `mode: "local_adapter"` | Would report receipt verification status |

---

## 6. Usage Example

### Via REST API
```bash
# Inspect integration metadata and prior local showcase runs
curl -s http://localhost:3000/api/v1/irys/showcase

# Run a local adapter showcase trace (auth required when configured; see docs/API.md)
curl -s -X POST http://localhost:3000/api/v1/irys/showcase/run \
  -H "Content-Type: application/json" \
  -H "X-API-Key: pf_your_ingest_key" \
  -d '{"topic":"Auditability requirements for regulated AI swarms"}'
```

### Via TypeScript Adapter
```ts
import { convertIrysBlackboardToProofFlowChain } from './src/server/irys-swarm-adapter.ts';

const trace = convertIrysBlackboardToProofFlowChain('exec-swarm-1', [
  {
    entryId: 'b-01',
    swarmRunId: 'swarm-1',
    workerAgentId: 'agent-research',
    workerAgentName: 'Research Agent',
    kind: 'input',
    iteration: 0,
    parentEntryIds: [],
    summary: 'Accepted task',
    payload: { topic: 'Vendor compliance check' },
    timestamp: '2026-12-31T00:00:00.000Z',
  },
]);

console.log(trace.mode);                 // 'local_adapter'
console.log(trace.verification.status);  // 'verified'
```

---

## 7. Troubleshooting

- **`liveIrysNetworkConnected: false` appears in `/ready` or event metadata:** Expected behavior. ProofFlow intentionally exposes honest adapter status rather than simulating live network transactions.
- **Invalid blackboard entry error:** Ensure every entry provides non-empty `entryId`, `workerAgentName`, and valid ISO-8601 `timestamp`.
- **Parent reference mismatch in verification:** `parentEntryIds[0]` must reference an earlier `entryId` in the array so `sequence_index` ordering preserves causal DAG validity.

---

## 8. Limitations

- Does not persist or query data on a hosted Irys network.
- Does not generate fake transaction hashes or fake on-chain confirmations.
- Designed with a clean adapter boundary so an official remote connector can be added in the future without altering ProofFlow's core hashing, verification, or UI layers.
