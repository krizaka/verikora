import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

// The heavy lock of the Mac says how many workers a push may start, in `VITEST_MAX_WORKERS` (krizaka-internal#8328). Turbo gives a task only
// the variables `turbo.json` names, and starts up to ten tasks at once: without the two rules below a push takes every core, whatever its
// share, and tests time out in files nobody touched. CI sets no such variable and keeps the defaults of its tools.
const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const bin = mkdtempSync(join(tmpdir(), "turbo-workers-"));
const SHOWN = ["turbo", "vitest", "jest"];
for (const tool of [...SHOWN, "pnpm", "node", "ast-grep", "krizaka-sg-ratchet"]) {
  writeFileSync(join(bin, tool), SHOWN.includes(tool) ? '#!/bin/sh\necho "${0##*/} $*"\n' : "#!/bin/sh\n");
  chmodSync(join(bin, tool), 0o755);
}
afterAll(() => rmSync(bin, { recursive: true }));

/** The task runners a package script starts, each one replaced by a program that prints its arguments. */
const commands = (path, script, env = {}) =>
  execFileSync("/bin/sh", ["-c", read(path).scripts[script]], {
    encoding: "utf8",
    env: { PATH: `${bin}:/bin`, ...env },
  })
    .trim()
    .split("\n");

it("the test task receives the number of workers the push was given", () => {
  expect(read("turbo.json").tasks.test.passThroughEnv).toContain("VITEST_MAX_WORKERS");
});

describe("under a slot of 3 workers", () => {
  const slot = { VITEST_MAX_WORKERS: "3" };

  it("one suite runs at a time with the slot's workers", () => {
    expect(commands("package.json", "test", slot)).toEqual(["turbo run test --concurrency=1", "vitest run"]);
    expect(commands("apps/mobile/package.json", "test", slot)).toEqual(["jest --maxWorkers=3"]);
  });

  it("the checks that are one process each fill the slot", () => {
    expect(commands("package.json", "lint", slot)).toEqual(["turbo run lint --concurrency=3"]);
    expect(commands("package.json", "typecheck", slot)).toEqual(["turbo run typecheck --concurrency=3"]);
  });
});

it("without a slot, as on CI, each tool keeps its own default", () => {
  expect(commands("package.json", "lint")).toEqual(["turbo run lint"]);
  expect(commands("package.json", "typecheck")).toEqual(["turbo run typecheck"]);
  expect(commands("package.json", "test")).toEqual(["turbo run test", "vitest run"]);
  expect(commands("apps/mobile/package.json", "test")).toEqual(["jest"]);
});
