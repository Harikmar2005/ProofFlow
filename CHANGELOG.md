# Changelog

All notable changes to ProofFlow are documented here. Because this repository has no prior tagged releases or Git commit history in this workspace, entries reflect the current **unreleased pre-1.0 hackathon edition** without fabricating historical dates or version tags.

**Recommended Initial Tag:** `v0.1.0-hackathon` *(do not tag or publish until owner approves and selects a `LICENSE`).*

## [Unreleased] — Candidate `v0.1.0-hackathon`

### Added
- **Guided 3-Minute Hackathon Demo (`/demo`)**: 7-stage interactive workflow (`Start` → `Live Graph` → `Cryptographic Verification` → `Execution Time Machine` → `Isolated Tamper Simulation` → `Incident Investigation` → `Proof Passport` → `Summary`) with fullscreen, timer, auto-advance, polling fallback, and safe isolated reset (`src/views/HackathonDemoView.tsx`, `src/server/hackathon-demo.ts`, `tests/hackathon-demo.test.ts`).
- **Light, Dark & System Design System**: Centralized CSS tokens in `src/index.css`, `ThemeProvider` / `useChartTheme()` in `src/lib/theme.tsx`, `ThemeSwitcher`, and anti-flash initialization in `index.html`.
- **Innovation Verification Suite**:
  - Execution Time Machine historical playback
  - ProofFlow Trust Score (`0–100` explainable factor breakdown)
  - Proof Passport (`pf-passport-v1`) JSON & Markdown export, independent verification, and revocable public proof links (`?proof=<shareId>`)
  - 7-scenario isolated Tamper Detection Lab
  - Incident Investigation forensics (confirmed cryptographic vs. heuristic)
  - Side-by-side Workflow Comparison
  - Irys Stateful Swarms local blackboard adapter (`irys-blackboard-adapter-v1`, honestly marked `liveIrysNetworkConnected: false`)
- **Production Deployment & Hardening**:
  - Startup env validation (`src/server/env-config.ts`) and structured secret-safe logging
  - `DATABASE_URL` support alongside Cloud SQL `SQL_*` vars with enforced remote TLS in production
  - `GET /health`, `GET /healthz`, `GET /ready`, `GET /readyz`, bounded HTTP timeouts, JSON API 404/error handlers
  - Rate limiting, concurrency guard, and TTL cleanup on public demo routes
  - Idempotent CLI demo seed script (`scripts/seed-demo.ts`)
  - Multi-stage non-root `Dockerfile`, `.dockerignore`, local `docker-compose.yml`, `.github/workflows/ci.yml`, and `DEPLOYMENT.md`
- **Open-Source Documentation Kit**: `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `ROADMAP.md`, `CHANGELOG.md`, `HACKATHON_DEMO.md`, updated `docs/*`, executable Python examples in `examples/`, and GitHub issue/PR templates.

### Security & Fixes
- Fixed `keyTrustLevel` reporting so self-embedded keys are never falsely presented as pinned/trusted (`trusted_registry` vs. `self_embedded` vs. `untrusted`).
- Enforced Merkle inclusion proof metadata validation (`leafIndex`, `eventCount`, `eventHash`).
- Unified cross-tenant authorization on `POST /api/v1/executions/:id/finalize` via `canAccessTenantResource`.
- Fixed light-mode text contrast in `RunDemoModal.tsx` and `LandingView.tsx`.
- Corrected `docs/PYTHON_SDK.md` method/parameter names to match the actual `python-sdk/proofflow/` implementation.

### Known Limitations
- No `LICENSE` file committed yet (awaiting owner approval: MIT vs. Apache-2.0).
- Live hosted Irys network integration is not connected (`local_adapter` active).
- No external production URL deployed yet.
