# Build: install production dependencies with npm.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Run: plain Alpine with only the Node binary and the app. No npm, npx or corepack (not needed to run, and they
# bring their own dependencies); Alpine packages get their latest security fixes.
FROM alpine:3.23
RUN apk upgrade --no-cache && apk add --no-cache libstdc++ \
 && addgroup -g 1000 node && adduser -u 1000 -G node -s /bin/sh -D node
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json index.mjs mcp.mjs repos.mjs workspace.mjs schema.sql ./
USER node
EXPOSE 8787
CMD ["node", "index.mjs"]
