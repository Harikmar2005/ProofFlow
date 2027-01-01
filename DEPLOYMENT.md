# ProofFlow — Production Deployment Guide

**Project:** ProofFlow — Cryptographically Verifiable AI Execution Infrastructure  
**Hackathon:** Irys Hackathon – Hack2skill  
**Repository:** https://github.com/Harikmar2005/ProofFlow

> **No external deployment or paid subscription has been created automatically.** Follow the steps below (or approve provisioning first) to publish ProofFlow safely.

---

## 1. Architecture Summary

ProofFlow is a **single unified Node.js service** (`server.ts`) that serves:
- The built **React 19 + Vite** SPA (`dist/`), including SPA fallback for `/demo` and `?proof=<shareId>`.
- **Express REST APIs** (`/api/v1/*`, `/health`, `/healthz`, `/ready`, `/readyz`, `/.well-known/proofflow-keys.json`).
- **Authenticated WebSocket stream** (`/ws`) with single-use tickets, origin checks, and per-user/IP limits.
- **Real cryptographic engine** (`pf-ev-v2` RFC 8785 canonical JSON + SHA-256 chain, domain-separated Merkle root, Ed25519 signing).
- **Isolated local Irys blackboard adapter** (`irys-blackboard-adapter-v1`; upstream `dl1683/irys-stateful-swarms` has no published npm/PyPI SDK).

Because the backend already serves the built frontend and WebSockets from a single process, **deploying one container/web service + one hosted PostgreSQL database** is simpler, cheaper, and avoids split-origin CORS/cookie issues.

---

## 2. Recommended Hosting Architecture

| Tier | Recommended Option | Why It Fits ProofFlow | Key Free-Tier / Pricing Notes |
| :--- | :--- | :--- | :--- |
| **Compute (Primary — Zero-Card Option)** | **Render Web Service** (Docker or Node) | Native WebSockets, single-service frontend + API, HTTPS automatic, reads `PORT` automatically | Free tier sleeps after **15 min** inactivity (drops idle WS; cold start ~30–50s). Paid Starter removes sleep. |
| **Compute (Best Reliability)** | **Google Cloud Run** (Docker) | Always-free quota (180k vCPU-s, 360k GiB-s, 2M reqs/mo), native WebSockets & HTTPS, scales cleanly | Requires a billing account linked (Blaze/Cloud billing). Use `--min-instances=1` only if you want zero cold starts (incurs cost). |
| **Compute (Alternative)** | **Railway** | Simple Docker/GitHub deploys + native WebSockets | Free tier offers limited credit/usage; Hobby plan starts at $5/mo (includes $5 usage). |
| **Database (Recommended Free Postgres)** | **Neon PostgreSQL (Free)** | Permanent $0 tier, **1 GB storage**, 100 CU-hours/mo, TLS required & supported via `DATABASE_URL`, **no 30-day deletion** (unlike Render Free Postgres!) | Auto-suspends after 5 min idle (first query wakes in ~1s). |
| **Database (Alternative)** | **Supabase PostgreSQL (Free)** | $0 tier, 500 MB DB, TLS supported via `DATABASE_URL` | Auto-pauses after 1 week of inactivity; no automated backups on free tier. |

> **Why NOT Vercel-only?** Vercel Serverless Functions do not support long-lived stateful WebSocket servers (`/ws`). You would need a separate backend host anyway.  
> **Why NOT Render Free Postgres?** Render Free PostgreSQL expires and is deleted after **30 days**—use **Neon Free** instead for durable hackathon evaluation.

**Recommended Zero-Cost Hackathon Stack:**
- **App Service:** Render Web Service (Docker) *or* Google Cloud Run (`Dockerfile` included).
- **Database:** Neon PostgreSQL (Free Tier) via `DATABASE_URL`.
- **Auth:** Existing Firebase Authentication project (`firebase-applet-config.json`).

---

## 3. Required Accounts & Services

1. **GitHub** account hosting `Harikmar2005/ProofFlow`.
2. **Neon** account (free, no credit card) for hosted PostgreSQL.
3. **Render** account (free) **or** **Google Cloud** account (Cloud Run).
4. **Firebase** project (already configured in `firebase-applet-config.json`) — add your production domain to *Authentication → Settings → Authorized domains*.
5. *(Optional)* **Google AI Studio / Gemini API key** only if you want live LLM workflow runs in addition to the deterministic `/demo` workflow.

---

## 4. Environment Variable Configuration

Copy `.env.example` for local use. **Never commit `.env`, `.pem`, `.key`, or service-account JSON files.**  
**Never prefix server-side secrets with `VITE_`.**

| Variable | Required in Prod? | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | Yes | Set to `production`. |
| `PORT` | Auto-assigned | Hosting provider port (defaults to `3000`). |
| `APP_URL` | Yes | Public HTTPS origin, e.g. `https://proofflow.onrender.com`. |
| `DATABASE_URL` | Yes (or `SQL_*`) | Hosted Postgres connection string (`postgresql://...?sslmode=require`). Takes precedence over `SQL_*`. |
| `PROOFFLOW_SIGNING_PRIVATE_KEY` | Recommended | PKCS#8 Ed25519 private key (PEM with `\n` escapes or base64 DER). Persists signing identity across restarts. |
| `PROOFFLOW_SIGNING_KEY_ID` | Recommended | Stable key identifier (e.g., `pf-prod-ed25519-01`). |
| `PROOFFLOW_PUBLIC_KEYS_JSON` | Optional | JSON array of rotated/retired public keys so historical proofs continue verifying after key rotation. |
| `ADMIN_EMAILS` | Recommended | Comma-separated verified emails granted admin role on Google/Firebase sign-in. |
| `ALLOWED_CORS_ORIGINS` | Optional | Additional allowed HTTPS origins (comma-separated, never `*`). |
| `ALLOWED_WS_ORIGINS` | Optional | Additional allowed WebSocket HTTPS origins (comma-separated). |
| `GEMINI_API_KEY` | Optional | Server-side key for live Gemini workflow runs. `/demo` works without it. |
| `IRYS_MODE` | Optional | Keep `local_adapter` (default). |
| `ENABLE_TAMPER_DEMO` | Optional | Always ignored (hard-disabled) when `NODE_ENV=production`. |
| `MAX_CONCURRENT_DEMO_STARTS` | Optional | Default `4`. Protects against simultaneous demo bursts. |
| `MAX_ACTIVE_DEMO_EXECUTIONS` | Optional | Default `25`. Caps retained isolated `exec-hdemo-*` rows. |
| `DEMO_EXECUTION_TTL_HOURS` | Optional | Default `24`. Auto-prunes expired isolated demo rows only. |
| `RATE_LIMIT_*` | Optional | Per-endpoint request limits (see `.env.example`). |
| `WS_MAX_CONNECTIONS` / `WS_MAX_PER_USER` / `WS_MAX_PER_IP` | Optional | WebSocket caps (`200` / `5` / `20`). |

---

## 5. Generate Persistent Ed25519 Signing Key

Run locally once and store the output directly in your hosting provider's secret manager (do **not** commit it):

```bash
node -e "
const crypto = require('node:crypto');
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
console.log('KEY_ID: pf-prod-ed25519-2026-01');
console.log('PRIVATE (single-line env value):');
console.log(privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\\\n'));
console.log('PUBLIC (safe to publish / archive for rotation):');
console.log(publicKey.export({ type: 'spki', format: 'pem' }));
"
```

- Public verification keys are served automatically at `GET /.well-known/proofflow-keys.json`.
- **Key Rotation:** Before replacing `PROOFFLOW_SIGNING_PRIVATE_KEY`, append the old public key entry to `PROOFFLOW_PUBLIC_KEYS_JSON` with `"status": "rotated"` so historical Proof Passports keep verifying.

---

## 6. Database Setup & Migrations

Using your Neon (or Supabase / Cloud SQL) `DATABASE_URL`:

```bash
export DATABASE_URL="postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require"

# Apply schema migrations from ./drizzle
npm run db:migrate

# Optional: idempotently seed demo workflows (never overwrites existing data)
npm run db:seed
```

- ProofFlow enforces TLS (`ssl: { rejectUnauthorized: true }`) for remote TCP hosts in production and rejects `SQL_SSL=false` for non-local hosts.
- Never run destructive resets against production databases.

---

## 7. Deploying ProofFlow

### Option A: Render Web Service (Recommended Zero-Cost Option)
1. Push your branch to GitHub (`Harikmar2005/ProofFlow`).
2. Create a **New → Web Service** connected to your repo.
3. Choose **Environment: Docker** (uses the included multi-stage non-root `Dockerfile`).
4. Set Health Check Path to **`/health`**.
5. Add environment variables from Section 4 (`NODE_ENV=production`, `DATABASE_URL`, `APP_URL`, `PROOFFLOW_SIGNING_PRIVATE_KEY`, `PROOFFLOW_SIGNING_KEY_ID`, `ADMIN_EMAILS`).
6. Deploy, then add your Render domain (`*.onrender.com`) to Firebase Auth → Authorized domains.

### Option B: Google Cloud Run (Recommended Reliability Option)
*(Requires your approval & linked GCP billing account — stays within Always Free quota for light hackathon traffic.)*

```bash
gcloud run deploy proofflow \
  --source . \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --port 3000 \
  --min-instances 0 \
  --max-instances 3 \
  --set-env-vars "NODE_ENV=production,IRYS_MODE=local_adapter"
```

Attach `DATABASE_URL`, `APP_URL`, `PROOFFLOW_SIGNING_PRIVATE_KEY`, `PROOFFLOW_SIGNING_KEY_ID`, and `ADMIN_EMAILS` using **Secret Manager** or `--set-secrets`, never plaintext in Git.

### Local Verification With Docker Compose
```bash
docker compose up --build
```
*(Starts ProofFlow + PostgreSQL 16 locally on `http://localhost:3000` with `NODE_ENV=development` for the non-TLS local Postgres container.)*

---

## 8. HTTPS, WebSockets & Auth Configuration

- **HTTPS:** Terminated automatically by Render, Railway, and Cloud Run. HSTS (`Strict-Transport-Security`) is emitted when `NODE_ENV=production`.
- **WebSockets (`/ws`):** Frontend dynamically derives `wss://` on HTTPS origins and `ws://` on HTTP origins using `window.location.host` — zero hardcoded `localhost` URLs. Add your deployed origin to `APP_URL` / `ALLOWED_WS_ORIGINS`.
- **Firebase Auth:** Add the exact deployed domain (without `https://`) under **Firebase Console → Authentication → Settings → Authorized domains**.
- **SPA Routing:** `server.ts` serves `dist/index.html` for all non-`/api/*` routes, so direct refreshes on `/demo` and `/?proof=<shareId>` return HTTP 200.

---

## 9. Irys Stateful Swarms Integration Status

- **Official Reference:** https://github.com/dl1683/irys-stateful-swarms
- **Actual Status:** `local_adapter` (`irys-blackboard-adapter-v1`, `liveIrysNetworkConnected: false`).
- **Reason:** Upstream `dl1683/irys-stateful-swarms` does not publish an official npm or PyPI SDK. ProofFlow uses a local deterministic blackboard adapter that records every state transition into **real** RFC 8785 canonical SHA-256 hash chains, Merkle roots, and Ed25519 signatures. No live hosted Irys transaction anchoring is claimed or faked.

---

## 10. Post-Deployment Verification Checklist

Run against your live URL (`https://YOUR-DOMAIN`):
- [ ] `GET /health` returns HTTP `200` (`{ "status": "ok" }`).
- [ ] `GET /ready` returns HTTP `200` with `"database": "ok"` and `"signingKeyConfigured": true`.
- [ ] `GET /.well-known/proofflow-keys.json` returns public key(s) only (no private keys).
- [ ] `GET /` and direct refresh of `GET /demo` return HTTP `200`.
- [ ] Launch the 3-minute guided demo at `/demo`, play Time Machine, run isolated tamper simulation (**Integrity Violation Detected**), inspect forensic incident report, download Proof Passport JSON + Markdown report, click **Independent Verify**, and click **Reset**.
- [ ] Light and dark themes render cleanly on desktop and mobile.
- [ ] Google sign-in works (domain authorized in Firebase) and WebSocket indicator turns live.
- [ ] Private routes return `401` when unauthenticated; non-demo IDs rejected by `/api/v1/hackathon-demo/*/reset`.

---

## 11. Troubleshooting & Rollback

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| Server exits on boot with `env_error` | Invalid `DATABASE_URL`, wildcard `*` in CORS/WS origins, invalid Ed25519 key, or `VITE_` secret prefix | Check structured boot logs (`env_error`) and fix the named env var. |
| `503` on `/ready` | Database unreachable or TLS mismatch | Verify `DATABASE_URL` includes `?sslmode=require` and DB is unpaused (Neon/Supabase). |
| Firebase Google sign-in popup fails | Deployed domain not authorized | Add domain in Firebase Console → Authentication → Settings → Authorized domains. |
| WebSocket shows polling fallback on `/demo` | Unauthenticated guest viewer (expected) or origin mismatch | Set `APP_URL` to the exact deployed HTTPS URL; signed-in users upgrade to `/ws`. |
| First request takes ~30–50s | Free-tier cold start / idle sleep | Render free spins down after 15 min idle; Neon suspends after 5 min idle. |

**Rollback:**
- **Render / Railway:** Open the **Events / Deploys** tab and click **Rollback** to the previous green image.
- **Cloud Run:** Re-route 100% traffic to the previous revision:
  ```bash
  gcloud run services update-traffic proofflow --to-revisions=PREVIOUS_REVISION=100 --region asia-southeast1
  ```
- **Database:** Migrations in `./drizzle` are additive; never drop tables during rollback. Restore from a Neon branch snapshot if needed.
