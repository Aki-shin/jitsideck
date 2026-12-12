# Multi-stage Dockerfile for JitsiDeck (Frontend SPA + Fastify API + SQLite)
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY client/package.json client/

RUN npm ci --no-audit --no-fund

COPY packages/shared packages/shared
COPY server server
COPY client client

RUN npm run build

FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
ENV HOST=0.0.0.0
ENV DATABASE_PATH=/app/data/jitsideck.db
ENV RECORDINGS_DIR=/app/recordings

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY client/package.json client/

RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/server/dist server/dist
COPY --from=builder /app/client/dist client/dist

RUN mkdir -p /app/data /app/recordings

EXPOSE 4000

HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/index.js"]
