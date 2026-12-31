# Environment Configuration & Troubleshooting

## Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes (or `SQL_*`) | PostgreSQL connection URL |
| `SQL_HOST`, `SQL_PORT`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DATABASE`, `SQL_SSL` | Alternative to `DATABASE_URL` | Cloud SQL / PostgreSQL connection parameters |
| `ADMIN_EMAILS` | Optional | Comma-separated emails automatically granted `admin` role on Firebase sign-in (default role is `developer`) |
| `GEMINI_API_KEY` | Optional | Server-side key for live Gemini 5-agent runs (`POST /api/v1/workflows/run` with `provider: "gemini"`). Never exposed to client code |
| `PROOFFLOW_SIGNING_PRIVATE_KEY` | Optional | Ed25519 PKCS#8 private key (PEM or base64 DER) enabling `POST /api/v1/executions/:id/finalize`. No insecure ephemeral fallback is used on the server |
| `PROOFFLOW_SIGNING_KEY_ID` | Optional | Explicit key identifier (otherwise derived deterministically from the SPKI public key hash) |
| `PROOFFLOW_PUBLIC_KEYS_JSON` | Optional | JSON array of rotated/revoked public keys for historical proof verification |
| `PROOFFLOW_ENABLE_TAMPER_DEMO` | Optional | Set to `true` only in sandbox/demo environments to enable legacy mutable `/tamper-demo` and `/restore-demo` endpoints |
| `VITE_FIREBASE_*` | Yes (for browser sign-in) | Public Firebase Web SDK client configuration |

Generate a fresh Ed25519 signing key pair locally:

```bash
node -e "const c=require('node:crypto');const {privateKey,publicKey}=c.generateKeyPairSync('ed25519');console.log(privateKey.export({format:'pem',type:'pkcs8'}));console.log(publicKey.export({format:'pem',type:'spki'}));"
```

Store the private key in your server secret manager or `.env` (never commit `.env` to Git).

## Security Notes

- **API keys** (`pf_...`) are stored as SHA-256 hashes only and carry explicit scopes (`read`, `ingest`, `admin`).
- **WebSocket connections** authenticate via short-lived tickets from `POST /api/v1/ws/ticket` and isolate private workflow events by ownership.
- **Secret & PII redaction** runs automatically before event hashing/persistence in both the 5-agent engine and `POST /api/v1/events`.
- **Read route scope:** In this preview deployment, read endpoints for demo runs remain accessible so guests can inspect sample executions. For multi-tenant production deployments, place all non-demo reads behind authentication and ownership checks.

## Common Errors

| HTTP / CLI Error | Cause | Fix |
| --- | --- | --- |
| `401 Unauthorized` | Missing/expired Firebase ID token or `x-api-key` | Sign in or pass a valid `pf_...` API key header |
| `403 Forbidden` | API key lacks required scope (`ingest`/`admin`), or caller does not own the private workflow/execution | Mint a key with the needed scope or use an admin/owner account |
| `409 Conflict` | Attempted to finalize an already-finalized execution, append events to a finalized execution, or run the tamper suite before finalization | Run `POST /executions/:id/finalize` first (for tamper suite) or start a new execution |
| `422 Unprocessable Entity` | Non-JSON-canonical value (`NaN`, `Infinity`, `undefined`) or invalid event chain linkage | Send valid JSON-serializable payloads with accurate `prevHash` |
| `503 Service Unavailable` | `GEMINI_API_KEY` missing for `provider: "gemini"`, or `PROOFFLOW_SIGNING_PRIVATE_KEY` missing for `/finalize` | Configure the required server env var, or explicitly pick `provider: "mock"` for offline testing |
| Python `ImportError: cryptography` | Optional Python package not installed | Run `pip install -e "python-sdk[crypto]"`, or pass `--skip-signature` for stdlib-only hash-chain & Merkle verification |
| Python `ImportError: httpx` | SDK HTTP dependency not installed | Run `pip install -e python-sdk` |
