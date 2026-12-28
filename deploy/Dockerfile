# The whole backend in one container, see start.ts.
FROM node:22-slim
WORKDIR /app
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
ENV NODE_ENV=production
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
COPY deploy deploy
USER node
CMD ["node", "--import", "tsx", "deploy/start.ts"]
