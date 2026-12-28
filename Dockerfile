# =============================================================================
# unisole-engine (modular monolith): engine (src/) + platform modules (modules/*)
# One image, one process, one port. Each module keeps its own package.json and
# is installed as an npm workspace. When adding a module, add its package.json
# COPY line in BOTH stages below.
# =============================================================================

# ---- Build stage ----
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY modules/school/package.json ./modules/school/package.json
COPY modules/telegram-bot/package.json ./modules/telegram-bot/package.json
RUN npm ci

COPY tsconfig.json drizzle.config.ts ./
COPY drizzle ./drizzle
COPY src ./src
# Module sources are needed at build time for their TypeScript contracts (index.d.ts).
COPY modules ./modules

RUN npm run build -w @unisole/telegram-bot && npm run build

# ---- Runtime stage ----
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY modules/school/package.json ./modules/school/package.json
COPY modules/telegram-bot/package.json ./modules/telegram-bot/package.json
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
# Modules run from source (school) or compiled dist/ (telegram-bot).
COPY modules ./modules
COPY --from=build /app/modules/telegram-bot/dist ./modules/telegram-bot/dist

# Runtime files written by the school module (see SCHOOL_DATA_DIR).
RUN mkdir -p /app/data/school
ENV SCHOOL_DATA_DIR=/app/data/school

EXPOSE 3000

CMD ["node", "dist/index.js"]
