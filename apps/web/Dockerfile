# syntax=docker/dockerfile:1
# Next.js frontend + API gateway/BFF.
FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
RUN npm install -g pnpm@11.15.1
WORKDIR /app

FROM base AS deps
# Copy only manifest files first so pnpm install is cached independently of
# source changes — only a lockfile or package.json bump busts this layer.
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY services ./services
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
# Copy the full source only for the build stage so changing src doesn't bust
# the dependency-install cache layer above.
COPY apps/web ./apps/web
RUN pnpm --filter @traceguard/web build

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app /app
WORKDIR /app/apps/web
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://localhost:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["pnpm", "start"]
