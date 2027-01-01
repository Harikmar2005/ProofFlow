# ProofFlow — Test Results & Performance Measurements

**Recorded:** 2027-01-01 (post-fix verification run)  
**Environment:** Linux container, Node.js (via `tsx` & `vite v8.4.6`), Python 3, **in-memory database fallback** (no PostgreSQL instance running inside this container).

---

## 1. Automated Test Suite Results

| Command | Result | Duration | Notes |
| :--- | :--- | :---: | :--- |
| `npm run typecheck` (`tsc --noEmit`) | **0 errors** | ~2s | Passed via `lint_applet` |
| `npm test` (7 TS suites via `tsx --test`) | **70 / 70 passed** (23 suites, 0 failed, 0 skipped) | 7.44s | Includes 3 new regression assertions in `tests/hackathon-demo.test.ts` (self_embedded key trust, tampered passport, malformed hex passport) |
| `npm run test:python` (`unittest`) | **6 / 6 passed** | 0.96s | Cross-language RFC 8785, Merkle, chain, pure-Python RFC 8032 Ed25519 |
| `npm run build` (`vite build`) | **Succeeded** (2,326 modules) | 0.95s build / 1.59s total | Emits 1 chunk-size warning (`>500 kB`) and 1 benign Rolldown `"use no memo"` warning |
| `PYTHONPATH=python-sdk python3 examples/*.py` | **4 / 4 passed** *(prior run, SDK unchanged)* | <2s | `basic_workflow`, `multi_agent_workflow`, `verify_proof`, `tamper_detection` |
| `bun audit` | **0 critical, 0 high, 1 moderate** | <1s | Moderate dev-only advisory: `esbuild <=0.24.2` (`GHSA-67mh-4wv8-2f99`) via `drizzle-kit`/`tsx`/`vite` |

### Tests That Could Not Be Executed Here
- **Live PostgreSQL migration/query integration test:** No PostgreSQL server is running inside the container. Schema compiles cleanly and Drizzle ORM types check with 0 errors. Run `npm run db:migrate && npm run db:seed` against your Neon/Postgres instance upon deploy.
- **Automated headless browser UI/contrast tests:** No Playwright/Cypress runner configured in this repo. Visual contrast, mobile responsiveness, and theme switching require manual browser review.

---

## 2. Production Bundle Size & Build Output

| Artifact | Raw Size | Gzipped |
| :--- | :---: | :---: |
| `dist/index.html` | 2.73 kB | 1.22 kB |
| `dist/assets/index-DzblS8v6.css` | 70.11 kB | 12.15 kB |
| `dist/assets/index-nhkFHsF3.js` | 1,821.22 kB | 481.01 kB |
| **Total `dist/`** | **1.9 MB** | — |

*(Note: Single JS bundle exceeds Vite's 500 kB recommendation; lazy route code-splitting is logged as P2 post-hackathon optimization.)*

---

## 3. Live API Response Time Measurements (In-Memory Fallback)

Measured directly against `http://localhost:3000` inside the local dev container (single client, warm server):

| Endpoint | HTTP | Latency |
| :--- | :---: | :---: |
| `GET /health` | 200 | 94ms *(first cold fetch)* |
| `GET /ready` | 200 | 5ms |
| `GET /api/v1/overview` | 200 | 5ms |
| `GET /api/v1/does-not-exist` | 404 | 3ms |
| `POST /api/v1/hackathon-demo/start` | 201 | 17ms |
| `GET /api/v1/hackathon-demo/:id/state` | 200 | 4ms |
| `POST /api/v1/hackathon-demo/:id/tamper` | 200 | 7ms |
| `POST /api/v1/hackathon-demo/:id/verify-passport` | 200 | 5ms |
| **Full Demo E2E cycle** (`start` → `state` → `tamper` → `verify` → `export` → `reset`) | 200/201 | **52ms–84ms total** |

*Measurement caveat: In-memory timings do **not** represent networked PostgreSQL latency, cold cloud container startup, or concurrent multi-user load.*
