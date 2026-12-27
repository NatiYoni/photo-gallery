# One recipe for all Node services. docker-compose.yml builds it once per service
# with a different APP, so each service still gets its own image and container.
FROM node:22-slim AS dependencies
WORKDIR /app
# Only the package files: Docker then reuses this slow step until a dependency changes.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY apps/gateway/package.json apps/gateway/
COPY apps/albums/package.json apps/albums/
COPY apps/photos/package.json apps/photos/
COPY apps/notifications/package.json apps/notifications/
COPY apps/reports/package.json apps/reports/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY tests/package.json tests/
RUN npm ci --omit=dev

FROM dependencies
ARG APP
ENV NODE_ENV=production
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/${APP} apps/${APP}
USER node
WORKDIR /app/apps/${APP}
# Node is started directly, not through npm, so it receives Docker's stop signal.
CMD ["node", "--import", "tsx", "src/main.ts"]
