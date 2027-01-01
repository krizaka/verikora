import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL(".", import.meta.url)) };
const include = ["lib/**/*.test.ts", "app/**/*.test.{ts,tsx}", "*.test.ts", "components/**/*.test.{ts,tsx}"];
// The files that share the one PostgreSQL of the run. They share its global rows too (the settings test closes the app for maintenance,
// the flows test seeds): side by side they read each other's state (503 MAINTENANCE in an unrelated file), so they run one at a time.
// @fixed: a test that reads many files (route list, name combinations) outlasts the 5 s default when the machine is busy; the bound is a technical margin, not a business value
const TIMEOUT_MS = 30_000;
// The public export's staged project links these same files (scripts/build-public.mjs): its links are not a second suite.
const generated = [".public-build/**", "out-public/**"];
const database = ["**/*.integration.test.ts", "lib/applicant-consent.test.ts", "lib/applicant-erasure.test.ts"];
const limitsInMemory = ["./tests/limits-in-memory.ts"];

// An absent APP_ACCESS closes every door (lib/access/access.ts): the suites run an open product, the closed ones say so themselves.
const env = { APP_ACCESS: "open" };

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          env,
          include,
          exclude: [...database, ...generated],
          environment: "node",
          setupFiles: limitsInMemory,
          testTimeout: TIMEOUT_MS,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "database",
          env,
          include: database,
          exclude: generated,
          environment: "node",
          setupFiles: limitsInMemory,
          fileParallelism: false,
        },
      },
    ],
  },
});
