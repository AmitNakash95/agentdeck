FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY index.mjs mcp.mjs schema.sql ./
USER node
EXPOSE 8787
CMD ["node", "index.mjs"]
