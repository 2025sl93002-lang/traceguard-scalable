# syntax=docker/dockerfile:1
# Event Ingestion Service — runs the TypeScript entrypoint via tsx.
FROM node:22.13.0-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
RUN npm install -g pnpm@11.15.1
WORKDIR /app

FROM base AS deps
COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY services/event-ingestion ./services/event-ingestion
RUN pnpm install --no-frozen-lockfile

FROM base AS runner
ENV NODE_ENV=production
COPY --from=deps /app /app
WORKDIR /app/services/event-ingestion
EXPOSE 4001
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||4001)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["pnpm", "start"]
