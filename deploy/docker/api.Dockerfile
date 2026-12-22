FROM oven/bun:1.4.5-slim AS console
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/console apps/console
COPY packages/ui packages/ui
COPY packages/sdk packages/sdk
COPY packages/contract packages/contract
COPY packages/id packages/id
RUN bun install --frozen-lockfile --ignore-scripts
WORKDIR /app/apps/console
RUN bun --bun run build

# Serve the static console alongside the API and provide Server Commands.
FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api apps/api
COPY packages/sdk packages/sdk
COPY packages/contract packages/contract
COPY packages/id packages/id
RUN bun install --frozen-lockfile --ignore-scripts
COPY --from=console /app/apps/console/dist/client apps/console/dist/client
WORKDIR /app/apps/api
RUN chmod +x src/haku.ts && ln -s /app/apps/api/src/haku.ts /usr/local/bin/haku
USER bun
