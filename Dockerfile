# syntax=docker/dockerfile:1
# Blitzquiz container image. Node 24 runs the TypeScript server directly; SQLite is the built-in
# node:sqlite module, so no compiler toolchain is needed.
#
# Build:  docker build -t localhost/blitzquiz:latest .
# Run:    see deploy/compose.yaml

# ---------- build: install dependencies, build the frontend, drop dev dependencies
FROM node:24-slim AS build
WORKDIR /app
# .npmrc keeps ignore-scripts=true (no package install scripts) and engine-strict=true
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---------- runtime: production dependencies, server code and the built frontend only
FROM node:24-slim
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000
WORKDIR /app
COPY --from=build /app/package.json /app/.npmrc ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/dist ./dist
RUN rm -f server/*.test.ts \
 && mkdir -p /data \
 && chown node:node /data \
 && chmod 700 /data
USER node
VOLUME /data
EXPOSE 3000
# node:24-slim has no curl/wget, so the check uses Node's built-in fetch
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Equivalent to "npm start" (without npm as the parent process, so signals reach Node directly)
CMD ["node", "--disable-proto=delete", "--env-file-if-exists=.env", "server/index.ts"]
