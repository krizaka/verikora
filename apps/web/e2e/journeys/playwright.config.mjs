// The customer journeys of Verikora (ADR-017, krizaka/.github#423), run as the seeded cast against the built app by
// scripts/ci-visual-start.sh (the cast is seeded there). The kit is @krizaka/page-audit/journey; nothing of it is copied here.
import { assertNoRetries } from "@krizaka/page-audit/journey";
import { defineConfig } from "@playwright/test";

const CLOSED_ORIGIN = "http://localhost:3100";

const config = {
  testDir: ".",
  testMatch: "**/*.journey.mjs",
  outputDir: "../../test-results/journeys",
  reporter: [["list"], ["html", { open: "never", outputFolder: "../../playwright-report/journeys" }]],
  workers: 2,
  retries: 0, // a flaky journey is a bug: fixed, or quarantined with an issue (the kit's cap), never retried
  timeout: 90_000,
  projects: [
    {
      name: "open",
      testIgnore: "**/access-closed.journey.mjs",
      use: { baseURL: process.env.VISUAL_BASE_URL ?? "http://localhost:3000" },
    },
    { name: "closed", testMatch: "**/access-closed.journey.mjs", use: { baseURL: CLOSED_ORIGIN } },
  ],
  // The same build, closed: no database, no secret, no key. Nobody signs in there, so it needs no cast.
  webServer: {
    // The job's own variables serve the open app: the closed one is started without them.
    command: "env -u DATABASE_URL -u MEDIA_DOCUMENTS_TENANT pnpm exec next start -p 3100",
    cwd: "../..",
    url: `${CLOSED_ORIGIN}/api/healthz`,
    env: {
      APP_ACCESS: "closed",
      APP_ENVIRONMENT: "prod",
      APP_PUBLIC_URL: CLOSED_ORIGIN,
      APP_SEARCH_INDEXING: "on",
      NODE_ENV: "production",
    },
  },
};
assertNoRetries(config);
export default defineConfig(config);
