import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

// krizaka-precheck runs `npm run dev:check` before a push (krizaka-internal#5917): it must run the repository's lint
// (the checks CI judges), and stay out of the slow build and test suites that CI and the merge queue run.
const scripts = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts;

test("dev:check exists and runs the lint", () => {
  assert.ok(scripts["dev:check"], "no dev:check script in package.json");
  assert.match(scripts["dev:check"], /\blint\b/);
});

test("dev:check runs neither the build nor the full test suite", () => {
  assert.doesNotMatch(scripts["dev:check"], /\b(build|test)\b/);
});
