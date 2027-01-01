import { memoryLimitStore } from "@krizaka/rate-limit";
import { vi } from "vitest";

/**
 * The tests count their limits in memory, apart for each file: a unit test has no database, and the windows of a database test would
 * still be full at the next run. `limits.integration.test.ts` reads the real store.
 */
vi.mock("@krizaka/rate-limit", async (original) => ({
  ...(await original<typeof import("@krizaka/rate-limit")>()),
  dbLimitStore: () => memoryLimitStore(),
}));
