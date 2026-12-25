FROM oven/bun:1.4.5-slim AS console
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/console/package.json apps/console/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/contract/package.json packages/contract/package.json
COPY packages/id/package.json packages/id/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts
COPY apps/console apps/console
COPY packages/ui packages/ui
COPY packages/sdk packages/sdk
COPY packages/contract packages/contract
COPY packages/id packages/id
WORKDIR /app/apps/console
RUN bun --bun run build

# Serve the static console alongside the API and provide Server Commands.
FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/contract/package.json packages/contract/package.json
COPY packages/id/package.json packages/id/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts --production
COPY apps/api apps/api
COPY packages/sdk packages/sdk
COPY packages/contract packages/contract
COPY packages/id packages/id
COPY --from=console /app/apps/console/dist/client apps/console/dist/client
WORKDIR /app/apps/api
RUN chmod +x src/haku.ts && ln -s /app/apps/api/src/haku.ts /usr/local/bin/haku
USER bun
