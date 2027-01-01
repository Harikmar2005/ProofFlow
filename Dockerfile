# syntax=docker/dockerfile:1

# --- Stage 1: Install dependencies & build frontend bundle ---
FROM node:22-alpine AS builder
WORKDIR /app

# Copy manifests first for better layer caching
COPY package.json tsconfig.json vite.config.ts index.html ./
COPY firebase-applet-config.json ./
COPY src ./src
COPY server.ts ./

# Install dependencies cleanly (supports environments with or without bun)
RUN npm install --no-audit --no-fund && npm run build

# --- Stage 2: Minimal non-root production runtime ---
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000

# Create dedicated unprivileged user
RUN addgroup -S proofflow && adduser -S proofflow -G proofflow

COPY --from=builder --chown=proofflow:proofflow /app/package.json ./package.json
COPY --from=builder --chown=proofflow:proofflow /app/node_modules ./node_modules
COPY --from=builder --chown=proofflow:proofflow /app/dist ./dist
COPY --from=builder --chown=proofflow:proofflow /app/server.ts ./server.ts
COPY --from=builder --chown=proofflow:proofflow /app/src ./src
COPY --chown=proofflow:proofflow drizzle ./drizzle
COPY --chown=proofflow:proofflow scripts ./scripts
COPY --chown=proofflow:proofflow firebase-applet-config.json ./firebase-applet-config.json

USER proofflow

EXPOSE 3000

# Probe /health using built-in Node fetch (no curl required in Alpine image)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["./node_modules/.bin/tsx", "server.ts"]
