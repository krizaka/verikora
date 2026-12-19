# Verikora web (Next.js standalone) — built by DigitalOcean App Platform from the repository root.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/core/package.json packages/core/package.json
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .
ARG APP_COMMIT_SHA=""
# The static pages (landing, privacy) bake the indexing flag at build: App Platform passes build variables as build args.
ARG APP_SEARCH_INDEXING=""
ENV APP_COMMIT_SHA=$APP_COMMIT_SHA APP_SEARCH_INDEXING=$APP_SEARCH_INDEXING NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @verikora/web build
# The OCR (Tesseract) runs in a worker thread whose requires the build's tracing cannot see: carry its packages, with their
# trained data (French, English) and the few they need, whole and with their symlinks (ADR-0010). The PDF reader (`unpdf`) is carried the same
# way: its worker finds it by folder (lib/extraction/package-dir.ts), no longer by a `require.resolve` the tracer followed. The smoke check proves it.
RUN mkdir /ocr && cd node_modules/.pnpm \
    && cp -a $(ls | grep -E \
      -e '^(tesseract\.js|tesseract\.js-core|bmp-js|idb-keyval|is-url|node-fetch|opencollective-postinstall|regenerator-runtime)@' \
      -e '^(wasm-feature-detect|zlibjs|tr46|whatwg-url|webidl-conversions)@' \
      -e '^@tesseract\.js-data\+' -e '^unpdf@') /ocr/
# Not shipped (about 35 MB): the browser builds of the core (`*.wasm.js`, the same WebAssembly embedded for a page; Node reads the `.wasm`)
# and the fast-model data (only `4.0.0_best_int` is read, lib/ocr/tesseract.ts). The smoke check reads a page, so a mistake here fails the build.
RUN find /ocr -path '*/tesseract.js-core@*' -name '*.wasm.js' -delete \
    && find /ocr -path '*/@tesseract.js-data/*' -mindepth 4 -maxdepth 6 -type d -name 4.0.0 -exec rm -rf {} +

# The runtime starts `node` only: it is Alpine plus the node binary of the build stage's image (musl, same version) and its two
# libraries. npm, corepack, yarn and the headers (and the dependencies they bundle, flagged by the image scan) are never in a layer.
FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
# `apk upgrade` first: the pinned base can lag the Alpine repository (busybox 1.37.0-r32, OpenSSL 3.5.10, krizaka-internal#5566);
# drop it when a bumped digest already carries the fixes.
RUN apk upgrade --no-cache && apk add --no-cache "busybox>=1.37.0-r35" libstdc++ libgcc && addgroup -S verikora && adduser -S verikora -G verikora
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build --chown=verikora:verikora /repo/apps/web/.next/standalone ./
COPY --from=build --chown=verikora:verikora /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=verikora:verikora /ocr/ ./node_modules/.pnpm/
USER verikora
EXPOSE 8080
CMD ["node", "apps/web/server.js"]
