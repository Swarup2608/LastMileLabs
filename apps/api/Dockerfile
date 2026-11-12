# API image. Build context = repo root (the API reads ../../last_mile_labs and .forge/contracts/openapi.yaml).
#   docker compose up --build            # mongo + redis + api on :4000
#   docker compose run --rm api npm run seed -w apps/api
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
# workspace manifests only (apps/web is not built into this image)
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace apps/api --include=dev --no-audit --no-fund
COPY apps/api/tsconfig.json apps/api/
COPY apps/api/src apps/api/src
COPY .forge/contracts/openapi.yaml .forge/contracts/openapi.yaml
COPY last_mile_labs last_mile_labs
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:4000/health >/dev/null || exit 1
# server.ts runs the (idempotent) migrations before listening
CMD ["npm", "run", "start", "-w", "apps/api"]
