# ProofFlow Quick Start

Get ProofFlow running locally in under 2 minutes — either with zero external services (automatic in-memory database) or backed by PostgreSQL.

---

## Prerequisites

- **Node.js** `>= 20` (22 recommended) and `npm` (or `bun`)
- **Optional:** Python `>= 3.9` (for the Python SDK and offline CLI verifier)
- **Optional:** PostgreSQL 16 (omit `DATABASE_URL` / `SQL_HOST` for zero-setup in-memory evaluation)

---

## Option A: Zero-Setup Local Run (In-Memory Database)

```bash
# 1. Clone the repository
git clone https://github.com/Harikmar2005/ProofFlow.git
cd ProofFlow

# 2. Install dependencies
npm install

# 3. Copy the environment template
cp .env.example .env

# 4. Start ProofFlow (serves React UI + Express API + WebSockets on port 3000)
npm run dev
```

Verify the server is healthy:
```bash
curl -s http://localhost:3000/health
curl -s http://localhost:3000/ready
```

Open in your browser:
- **`http://localhost:3000`** — Landing page & Execution Intelligence Dashboard
- **`http://localhost:3000/demo`** — Interactive 3-minute guided hackathon demo (no API key or paid LLM required)

---

## Option B: Persistent PostgreSQL Setup

Configure either `DATABASE_URL` (e.g., Neon, Supabase, Render, Railway) or `SQL_HOST` / `SQL_DB_NAME` / `SQL_USER` / `SQL_PASSWORD` in `.env`, then apply migrations and seed demo data:

```bash
# Apply Drizzle SQL migrations
npm run db:migrate

# Seed idempotent demo workflows, agents, executions, and anomalies
npm run db:seed

# Start the server
npm run dev
```

Or run ProofFlow + PostgreSQL together via Docker Compose:
```bash
docker compose up --build
```

> **Note:** `docker-compose.yml` sets `NODE_ENV=development` for the local non-TLS Postgres container. Production deployments enforce TLS for remote database connections (`src/db/index.ts`). See [../DEPLOYMENT.md](../DEPLOYMENT.md) for production hosting instructions.

---

## Quick Verification Tour

1. Open **`http://localhost:3000/demo`** and click **`Launch Workflow`**.
2. Inspect the 7 hash-chained events in the **Intelligence Graph**.
3. Advance to **Verify** to inspect RFC 8785 hashes, Merkle root, and signature status.
4. Scrub through **Execution Time Machine** (pure historical playback — never re-runs external tools).
5. Trigger **Simulate Data Tampering** on an isolated clone and inspect the auto-generated forensic **Incident Investigation**.
6. Export a redacted **Proof Passport** (`pf-passport-v1`) JSON or Markdown report.

---

## Using the Python SDK & Offline Verifier

Install the local SDK from source (not yet published to PyPI):

```bash
pip install -e ./python-sdk
```

Run the zero-network examples immediately:

```bash
PYTHONPATH=python-sdk python3 examples/basic_workflow.py
PYTHONPATH=python-sdk python3 examples/verify_proof.py
PYTHONPATH=python-sdk python3 examples/tamper_detection.py
```

Verify any downloaded Proof Bundle offline (Python standard library only — zero external dependencies):

```bash
python3 -m proofflow.verify path/to/proof-bundle.json
```

See [PYTHON_SDK.md](PYTHON_SDK.md) for the full SDK reference.

---

## Next Steps

- [Architecture & Diagrams](ARCHITECTURE.md)
- [Cryptography Specification](CRYPTOGRAPHY.md)
- [Irys Integration (Honest Mode)](IRYS_INTEGRATION.md)
- [API Reference](API.md)
- [Testing Guide](TESTING.md)
- [Environment & Troubleshooting](ENVIRONMENT_AND_TROUBLESHOOTING.md)
