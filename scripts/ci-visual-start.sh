#!/usr/bin/env bash
# The app for the visual regression (krizaka/.github#375, the org's visual-regression.yml): the built web app on localhost:3000,
# the cast seeded (krizaka/.github#356), the moment the seed finished written to .visual-now (the browser's clock for the captures).
# PostgreSQL is the workflow's `postgres` service. Dev data only: the seed refuses anything but APP_ENVIRONMENT=dev.
set -euo pipefail
export APP_ENVIRONMENT=dev
# Who may come in: absent, every door is shut (apps/web/lib/access/access.ts).
export APP_ACCESS=open
export APP_SEARCH_INDEXING=off
# The installation's tenant id: the app refuses to start without it (krizaka-internal#3638); a CI-only tenant, never a real one.
export MEDIA_DOCUMENTS_TENANT=verikora-ci
export DATABASE_URL="postgresql://ci:ci-only-password@postgres:5432/ci"
export AUTH_SESSION_SECRET=ci-only-session-secret-0123456789abcdef
export AI_API_KEY=oz_ci_only_not_a_key
export PORT=3000
# A failure shows the last lines of the app and of the stand-in (a missing log is said by tail and passed over).
trap 'tail -100 web-visual.log sovkora-stand-in.log || true' ERR
# The CI holds no Sovkora key: the analyses are answered by a local stand-in that replays the recorded run (scripts/ci-sovkora-stand-in.mjs), never a real key.
# Its output is kept, and the app is built only once its port answers: a stand-in that never listened is a red here, not refused checks later.
export AI_API_URL=http://127.0.0.1:4010
(nohup node scripts/ci-sovkora-stand-in.mjs 4010 > sovkora-stand-in.log 2>&1 &)
for _ in $(seq 1 30); do curl -sf "$AI_API_URL/api/v1/studios/installations" >/dev/null && break; sleep 1; done
curl -sf "$AI_API_URL/api/v1/studios/installations" >/dev/null
# The date the console writes as « today »: one day for every capture, whatever day the job runs (lib/display-now.ts; the baselines were drawn on it).
export APP_VISUAL_NOW=2026-10-30T12:00:00Z
APP_REPORT_SIGNING_KEY="$(node -e 'process.stdout.write(require("crypto").generateKeyPairSync("ed25519").privateKey.export({type:"pkcs8",format:"der"}).toString("base64"))')"
export APP_REPORT_SIGNING_KEY
pnpm --filter @verikora/web build
export NODE_ENV=production
# The app's declared public origin (landingRedirect requires it in production: never read from the request's Host).
export APP_PUBLIC_URL=http://localhost:3000
(cd apps/web && nohup npx next start -p 3000 > ../../web-visual.log 2>&1 &)
for _ in $(seq 1 90); do curl -sf http://localhost:3000/api/healthz >/dev/null && break; sleep 1; done
curl -sf http://localhost:3000/api/healthz >/dev/null
# The migrations ran at the server's start; now the cast (Éric, Mira, Camille), idempotent. Every password is given:
# the built-in one serves a loopback database only, and this one is the `postgres` service.
APP_DEMO_ACCOUNT_EMAIL=eric@demo.verikora.test APP_DEMO_ACCOUNT_PASSWORD=ci-only-demo-password-0123 APP_DEMO_ADMIN_PASSWORD=local-cast-password-0123 QA_CAMILLE_PASSWORD=local-cast-password-0123 node scripts/demo-seed/cli.mjs --cast --reset --check
# The landlord demo persona (verikora#4785): one sample lease, no candidate data; not part of the cast fingerprint.
APP_DEMO_ACCOUNT_EMAIL=demo-landlord@demo.verikora.test APP_DEMO_ACCOUNT_PASSWORD=ci-only-demo-password-0123 node scripts/demo-seed/cli.mjs --persona demo-landlord
date -u +%Y-%m-%dT%H:%M:%SZ > .visual-now
echo "ready: http://localhost:3000 (dev, the cast seeded)"
