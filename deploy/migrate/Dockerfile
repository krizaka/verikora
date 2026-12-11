# The pre-deploy migration job of verikora-dev (krizaka-internal#3442): one bundled file (pg and the migrations inside), run by `node`.
# Built by DigitalOcean App Platform from the repository root as a PRE_DEPLOY job (deploy/digitalocean/dev.app.yaml); a non-zero exit stops the deploy.
FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/core/package.json packages/core/package.json
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY apps/web apps/web
COPY packages/core packages/core
# apps/web/lib/privacy/transfers.ts bundles the register (../../../../docs/privacy/transfers.json): copy only that file.
COPY docs/privacy/transfers.json docs/privacy/transfers.json
RUN pnpm --filter @verikora/web exec esbuild scripts/migrate.mts --bundle --platform=node --format=esm --target=node22 \
    --banner:js="import{createRequire}from'node:module';const require=createRequire(import.meta.url);" \
    --outfile=/out/migrate.mjs

FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914
WORKDIR /app
COPY --from=build /out/migrate.mjs ./migrate.mjs
RUN addgroup -S migrate && adduser -S migrate -G migrate
USER migrate
ENV NODE_ENV=production
CMD ["node", "migrate.mjs"]
