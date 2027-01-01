# ProofFlow Screenshots (Manual Capture Required)

No real UI screenshots have been committed yet. Do **not** replace these with synthetic mockups or fabricated images.

To capture authentic screenshots from a running local instance (`npm run dev` → `http://localhost:3000`), save PNGs using the exact filenames below at `1440×900` (Light theme preferred for readability; optional Dark theme variants with `-dark.png` suffix):

## Capture Checklist

| Filename | Page / View | What to Show |
| :--- | :--- | :--- |
| `dashboard.png` | `/` (Overview) | Execution Intelligence KPIs, trends chart, integrity summary, and recent runs. |
| `intelligence-graph.png` | Execution Detail → Graph | Multi-agent React Flow graph showing agent handoffs, tools, and verified chain links. |
| `time-machine.png` | Execution Detail → Time Machine | Playback controls (`0.5x–2x`), timeline scrubber, selected step payload & hash inspector. |
| `trust-center.png` | Trust & Verification | 0–100 ProofFlow Trust Score breakdown and verification history table. |
| `tamper-lab.png` | Tamper Detection Lab | Side-by-side original vs. tampered event hash diff after running `modified_payload`. |
| `incident-investigation.png` | Incident Investigation | Forensic report showing `Confirmed Cryptographic Violation`, first broken event, and remediation. |
| `proof-passport.png` | Proof Passport | Redacted `pf-passport-v1` card with fingerprint, public key ID, and verification badge. |
| `irys-integration.png` | Irys Integration | Honest `local_adapter` badge, 4-component stateful swarm flow, and verified trace. |
| `guided-demo.png` | `/demo` | Guided 3-minute hackathon demo header, stage stepper, timer, and active view. |

## Hygiene Before Committing Screenshots

- Ensure no personal emails, Firebase tokens, API keys (`pf_...`), or private keys appear in the viewport.
- Prefer demo executions (`exec-hdemo-*` or seeded demo workflows).
- Optimize large PNGs so repository clone size stays fast.
- Once captured, embed them in the root [`../../README.md`](../../README.md) Screenshots section.
