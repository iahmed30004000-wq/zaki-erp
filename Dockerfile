# Production image for the ERP «الإدارة العامة» (Next.js standalone + Prisma + PostgreSQL). Deployed by Coolify.
# The base is pinned like the OMS's, so a floating tag cannot move the OS under a deploy.
FROM node:24-alpine3.22 AS base

FROM base AS deps
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app
COPY package.json package-lock.json ./
# `postinstall` generates the Prisma client and syncs the kit: both need these files before `npm ci`.
COPY prisma ./prisma
COPY scripts/sync-kit.mjs ./scripts/sync-kit.mjs
COPY packages ./packages
RUN npm ci

FROM base AS builder
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
# One id per build: a tab opened before a deploy reloads instead of asking for files the new build no longer has.
ARG SOURCE_COMMIT
RUN NEXT_DEPLOYMENT_ID="${SOURCE_COMMIT:-build-$(date +%s)}" npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN apk add --no-cache libc6-compat openssl
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
# Prisma schema + migrations for `migrate deploy` at start, and the full node_modules (copied after standalone) for the prisma CLI.
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
USER nextjs
EXPOSE 3000
# The database question has its own door; this asks only «can the process answer», so a slow database never gets the site restarted.
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=6 CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
