# ProofFlow — Known Limitations

This document records ProofFlow's real, verified limitations honestly so judges, auditors, and adopters know exact boundaries before using or evaluating the platform.

## 1. Irys Integration
- **Local adapter only (`liveIrysNetworkConnected: false`):** Upstream `https://github.com/dl1683/irys-stateful-swarms` does not publish an official npm or PyPI client SDK. `src/server/irys-swarm-adapter.ts` converts typed blackboard transitions into real `pf-ev-v2` SHA-256 hash chains locally without making network calls or generating fake transaction IDs.

## 2. Cryptographic & Trust Boundaries
- **Does NOT prove factual accuracy or safety:** Cryptographic verification proves only that recorded logs were not altered *after* hashing and signing.
- **Does NOT prevent lying at the source:** A dishonest agent or compromised producer can fabricate data *before* hashing.
- **No external immutable checkpoint anchoring yet:** High-assurance protection against full-chain rewrites requires pinning the public signing key and exported Merkle root externally; automated anchoring (Irys / RFC 3161 / S3 Object Lock) is planned.
- **Software-resident signing key:** Production signing currently reads `PROOFFLOW_SIGNING_PRIVATE_KEY` from `process.env` (no cloud KMS/HSM signer implemented yet, though the `CommitmentSigner` interface is ready). When unset, `/demo` uses an in-memory `ephemeral_demo_key` labeled `self_embedded`.

## 3. Infrastructure, Scale & Security
- **In-memory fallback resets on restart:** When neither `DATABASE_URL` nor `SQL_HOST` is set, all runtime data resets on process restart.
- **Single-instance rate limiting & WS tickets:** Both stores live in Node.js memory; horizontal multi-replica deployments need Redis-backed shared state.
- **PostgreSQL live migrations not verified inside this sandbox:** Verified statically via Drizzle/TypeScript; verify `npm run db:migrate && npm run db:seed` when provisioning cloud Postgres.
- **Frontend single bundle (`1.82 MB` / `481 kB` gzipped):** Route-level code splitting has not yet been applied.
- **No external certifications:** ProofFlow holds **no** SOC 2, ISO 27001, HIPAA/BAA, or EU AI Act certification.
- **Dev-only dependency advisory:** `bun audit` flags `esbuild <=0.24.2` (moderate, dev server only) transitively inside `drizzle-kit`/`tsx`/`vite`. Zero critical/high advisories.

## 4. Ecosystem, Packaging & Legal
- **No `LICENSE` file yet:** Owner must approve and commit MIT or Apache-2.0 before formal open-source use.
- **Python SDK not on PyPI yet:** Install locally from source (`pip install -e ./python-sdk`).
- **No OpenTelemetry ingestion bridge yet:** Teams using LangSmith/Langfuse/Phoenix integrate via REST API or Python SDK.
- **No public live demo URL, video, or real screenshots committed yet:** Pending manual owner completion.
