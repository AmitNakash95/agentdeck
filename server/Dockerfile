# Build: install production dependencies with npm.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Run: plain Alpine with only the Node binary and the app. No npm, npx or corepack (not needed to run, and they
# bring their own dependencies); Alpine packages get their latest security fixes.
FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
RUN apk upgrade --no-cache && apk add --no-cache libstdc++ \
 && addgroup -g 1000 node && adduser -u 1000 -G node -s /bin/sh -D node
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json index.mjs core.mjs http.mjs postgres.mjs mcp.mjs repos.mjs context.mjs review.mjs queues.mjs work.mjs input.mjs agents.mjs board.mjs lessons.mjs slack.mjs asks.mjs help.mjs passkeys.mjs sso.mjs sessions.mjs oauth.mjs teams.mjs secrets.mjs help-text.mjs personal.mjs schema.sql ./
COPY web ./web
USER node
EXPOSE 8787
# For Docker itself and Compose; Cloud Run and ECS use their own probes.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO /dev/null "http://127.0.0.1:${PORT:-8787}/ready" || exit 1
CMD ["node", "index.mjs"]
