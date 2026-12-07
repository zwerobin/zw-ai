# Collaboration room: web app (Vite) + server (Bun), bundled into one image.
# Exact versions (updated via Dependabot pull requests, not silently on rebuild).
FROM oven/bun:1.3.14 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
# Entra ids are not secret; Vite inlines them into the web app.
ARG VITE_ENTRA_CLIENT_ID
ARG VITE_ENTRA_TENANT_ID
ENV VITE_ENTRA_CLIENT_ID=$VITE_ENTRA_CLIENT_ID VITE_ENTRA_TENANT_ID=$VITE_ENTRA_TENANT_ID
RUN bun run build \
 && bun build server/index.ts --target=bun --outfile=server.js --minify

FROM oven/bun:1.3.14-slim
WORKDIR /app
COPY --from=build /app/server.js ./server.js
COPY --from=build /app/dist ./dist
ENV PORT=8080 STATIC_DIR=/app/dist DATA_DIR=/data NODE_ENV=production
USER bun
EXPOSE 8080
CMD ["bun", "server.js"]
