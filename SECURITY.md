# Security Policy

## Supported Versions

ProofFlow is currently an active hackathon / pre-1.0 open-source codebase. Only the latest commit on the default branch receives security fixes.

| Version / Branch | Supported |
| :--- | :--- |
| `main` (latest) | Yes |
| Earlier snapshots / forks | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

To report a vulnerability privately:
1. Preferred: Use **GitHub Private Vulnerability Reporting** (if enabled by the repository owner under the repository's **Security → Advisories** tab).
2. Maintainer Security Contact: **[CONFIG REQUIRED — Repository owner should add a dedicated security contact email before public production launch]**

When reporting, please include:
- A clear description of the vulnerability and potential impact.
- Affected files, endpoints, or configuration.
- Step-by-step reproduction instructions or a minimal proof of concept.
- Any suggested remediation (optional).

## Response Expectations

As an early-stage open-source project maintained independently:
- **Initial acknowledgment:** Best-effort within 72 hours.
- **Triage & fix timeline:** High-severity issues affecting secrets, auth bypass, cross-tenant isolation, or cryptographic verification integrity are prioritized immediately.
- **Coordinated disclosure:** Please allow reasonable time to publish a patch before disclosing details publicly.

## Security Scope

In scope:
- Backend API routes (`/api/v1/*`, `/ws`, `/.well-known/proofflow-keys.json`)
- Authentication, API key scopes, and tenant isolation (`src/middleware/auth.ts`)
- Cryptographic event hashing, Merkle trees, Ed25519 signing, and offline verifiers
- Proof Passport / Proof Bundle redaction and public proof sharing (`?proof=<shareId>`)
- Demo isolation & cost-protection controls (`/api/v1/hackathon-demo/*`)
- Docker and environment validation safeguards

Out of scope:
- Denial-of-service against free-tier preview hosts
- Reports about `local_adapter` Irys behavior or `ephemeral_demo_key` trust labels that are already explicitly documented
- Theoretical attacks requiring full server compromise or stolen private signing keys (see [docs/CRYPTOGRAPHY.md](docs/CRYPTOGRAPHY.md))

## Sensitive Data & Cryptographic Key Handling

- **Never commit** `.env`, `*.pem`, `*.key`, service-account JSONs, or API tokens to Git.
- Store `PROOFFLOW_SIGNING_PRIVATE_KEY`, `DATABASE_URL`, `SQL_PASSWORD`, and `GEMINI_API_KEY` exclusively in server-side environment variables or a secret manager (never prefixed with `VITE_`).
- Proof Passports (`pf-passport-v1`) and public proof links (`?proof=<shareId>`) redact sensitive fields and never expose private signing keys.
- In production (`NODE_ENV=production`), `ENABLE_TAMPER_DEMO` is hard-disabled and remote PostgreSQL connections enforce TLS (`rejectUnauthorized: true`).

## Known Limitations

- Cryptographic verification proves log integrity **after recording**, not factual accuracy of AI outputs or honesty of the event producer.
- In environments without `PROOFFLOW_SIGNING_PRIVATE_KEY`, `/demo` uses an in-memory ephemeral Ed25519 key explicitly labeled `ephemeral_demo_key`.
- Rate-limiting buckets are in-memory per process; multi-instance production deployments should plug in a shared store (e.g., Redis) via the `RateLimitStore` interface in `src/middleware/rate-limit.ts`.
- `bun audit` currently reports 1 moderate dev-only advisory (`esbuild <=0.24.2` nested inside `drizzle-kit`/`tsx`/`vite` build tools; not exposed in production runtime).
