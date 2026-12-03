FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
RUN npm ci
COPY apps ./apps
COPY scripts ./scripts
RUN npm run build
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 API_PORT=4000 PORT=3000 COOKIE_SECURE=true
COPY --from=builder --chown=node:node /app /app
USER node
EXPOSE 3000
CMD ["node", "scripts/start.mjs"]
