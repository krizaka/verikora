import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

// Turbo gives a task only the variables `turbo.json` names. The heavy lock of the Mac says how many workers a push may start in this one;
// without it each suite takes every core, and tests time out in files nobody touched (krizaka-internal#8328).
const turbo = JSON.parse(readFileSync(new URL("../turbo.json", import.meta.url), "utf8"));

it("the test task receives the number of workers the push was given", () => {
  expect(turbo.tasks.test.passThroughEnv).toContain("VITEST_MAX_WORKERS");
});
