import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const BUILD_CI = JSON.parse(read("package.json")).scripts["build:ci"];

// A stub command that writes each call to a log and fails on the call that names $FAIL_ON.
const stub = (name) => `#!/usr/bin/env bash
echo "${name} $*" >> "$CALLS_LOG"
if [[ -n "\${FAIL_ON:-}" && " $* " == *" $FAIL_ON "* ]]; then exit 3; fi
`;

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ci-public-export-"));
  for (const name of ["pnpm", "turbo"]) {
    writeFileSync(join(dir, name), stub(name));
    chmodSync(join(dir, name), 0o755);
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the `build:ci` command line as `pnpm run` would, with the stubs first on PATH. */
function runBuildCi(failOn) {
  const log = join(dir, "calls.log");
  const result = spawnSync("bash", ["-c", BUILD_CI], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CALLS_LOG: log, FAIL_ON: failOn ?? "" },
    encoding: "utf8",
  });
  return { status: result.status, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
}

// The public export guards main through the one required check, `ci / CI gate` (krizaka-internal#6070): `build:ci` is the
// build step of the verify job of krizaka/.github node-ci.yml, and the gate is red whenever verify did not succeed.
describe("the public export in the CI build", () => {
  it("builds the app, then the public export, then checks it, once each", () => {
    expect(runBuildCi()).toEqual({
      status: 0,
      calls: [
        "turbo run build",
        "pnpm --filter @verikora/web check:app-scripts",
        "pnpm build:public",
        "pnpm --filter @verikora/web check:public",
      ],
    });
  });

  it("fails the build step when check:public fails", () => {
    expect(runBuildCi("check:public").status).toBe(3);
  });

  it("fails the build step when build:public fails, and checks nothing", () => {
    expect(runBuildCi("build:public")).toEqual({
      status: 3,
      calls: ["turbo run build", "pnpm --filter @verikora/web check:app-scripts", "pnpm build:public"],
    });
  });

  it("fails the build step when a signed-in script holds the company record", () => {
    expect(runBuildCi("check:app-scripts").status).toBe(3);
  });

  it("is the build step of the CI gate's pipeline", () => {
    expect(read(".github/workflows/ci.yml")).toMatch(/^\s*build-script: build:ci\b/m);
  });

  it("has no second copy in its own workflow", () => {
    expect(existsSync(new URL("../.github/workflows/public-export.yml", import.meta.url))).toBe(false);
  });
});
