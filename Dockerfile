# Multi-stage build for street.com (Next.js 16, App Router).
# Requires next.config.ts to set `output: "standalone"` so the runtime
# stage only needs the traced node_modules subset, not the full install.

FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Optional public backup origin, used only after existing image sources fail.
ARG NEXT_PUBLIC_STREET_IMAGE_BACKUP_URL
ARG NEXT_PUBLIC_IMAGE_PROXY_URL
# Real values are injected at container runtime via Coolify env vars, not baked into the image.
RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Coolify's HTTP healthcheck invokes curl or wget inside the container.
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD curl -fsS http://127.0.0.1:3000/api/health/live || exit 1
CMD ["node", "server.js"]
