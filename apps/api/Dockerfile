# syntax=docker/dockerfile:1
FROM node:20-alpine AS base
RUN apk add --no-cache openssl && corepack enable
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @wizico/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @wizico/shared build && pnpm --filter @wizico/api build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/apps/api
EXPOSE 3001
# Apply migrations, seed demo data (idempotent), start.
CMD ["pnpm", "start:prod"]
