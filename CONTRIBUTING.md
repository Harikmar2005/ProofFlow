# Contributing to ProofFlow

Thank you for your interest in contributing to **ProofFlow** (*Don't just trust AI. Verify it.*)! ProofFlow is an early-stage open-source project, so we keep the contribution workflow lightweight, clear, and focused on engineering rigor and honest documentation.

## Development Setup

1. **Fork and clone** the repository:
   ```bash
   git clone https://github.com/<your-username>/ProofFlow.git
   cd ProofFlow
   ```
2. **Install dependencies:**
   ```bash
   npm install
   ```
   *(CI validates against `bun.lock` with `bun install --frozen-lockfile`.)*
3. **Configure local environment:**
   ```bash
   cp .env.example .env
   ```
   No database or API key is required for local development — ProofFlow runs automatically with an in-memory database fallback and deterministic demo mode.
4. **Start the dev server:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` (or `http://localhost:3000/demo`).

## Branch Naming

- `feat/<short-name>` — New feature or enhancement
- `fix/<short-name>` — Bug fix or regression patch
- `docs/<short-name>` — Documentation updates
- `sec/<short-name>` — Security hardening (report real vulnerabilities privately first — see [SECURITY.md](SECURITY.md))
- `test/<short-name>` — Test additions or improvements

## Coding Standards

- **TypeScript:** Strict mode, clean modular functions, no unused variables, explicit types on exported APIs.
- **Styling:** Use centralized CSS theme tokens (`pf-*` classes in `src/index.css` and `useChartTheme()` in `src/lib/theme.tsx`) so both Light (default) and Dark themes remain readable.
- **Cryptography:** Never invent custom cryptographic primitives. Use established libraries (`node:crypto`, `canonicalize`) and preserve cross-language compatibility between TypeScript (`src/server/crypto.ts`) and Python (`python-sdk/proofflow/crypto.py`).
- **Honesty in UI & Docs:** Clearly label local/fallback adapters (such as `irys-blackboard-adapter-v1`) and never fabricate metrics, test results, or verification states.
- **Secrets:** Never commit `.env`, `.pem`, `.key`, service-account JSONs, or API tokens.

## Commit Message Guidelines

Use concise imperative messages (Conventional Commits style preferred):
- `feat: add Merkle proof check for reordered events`
- `fix: handle empty execution events in Time Machine`
- `docs: clarify Ed25519 key rotation steps`
- `test: cover non-demo reset rejection`

## Testing Requirements

Before opening a pull request, run:

```bash
npm run typecheck
npm test
npm run test:python
npm run build
```

Any change to canonicalization, hashing, Merkle trees, signatures, or proof export formats **must** include tests covering both TypeScript and Python verifiers.

## Pull Request Process

1. Create a focused branch off `main`.
2. Update relevant documentation (`README.md`, `docs/*`) if behavior, APIs, or env vars changed.
3. Ensure all checks pass locally and CI stays green.
4. Open a pull request using the PR template explaining *what* changed, *why*, and *how you tested it*.

## Reporting Bugs & Requesting Features

- **Bugs:** Use the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md).
- **Features:** Use the [Feature Request template](.github/ISSUE_TEMPLATE/feature_request.md).
- **Docs:** Use the [Documentation template](.github/ISSUE_TEMPLATE/documentation.md).
- **Security Issues:** **Do not open public issues** for security vulnerabilities. Follow [SECURITY.md](SECURITY.md).
