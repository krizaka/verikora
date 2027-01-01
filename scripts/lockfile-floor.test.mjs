// Guard (krizaka-internal#7486): no copy of a package the `pnpm.overrides` lift sits below the patched version, so
// dropping an override brings the vulnerable copy back as a red test. The ranges are read from package.json, and one test pins the four advisory floors against its own table.
// Why each override exists (the one place for the reasons, JSON holds no comment):
//   ws           GHSA-37g9-w4hg-h9qr (patched 7.5.14 and 8.23.0)
//   cross-spawn  GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f (patched 7.1.1)
//   domutils     GHSA-42h4-gpjh-8xhf et al. (CVE-2026-145164, patched 4.1.0, pinned 4.1.2); css-select 5 needs domutils 3's isTag, so css-select moves to 7 with it
//   minimatch    GHSA-cf2h-pxjq-68xw: affected 11.0.0 to 11.0.6, patched 11.0.7 (source: osv.dev/vulnerability/GHSA-cf2h-pxjq-68xw);
//                the 3.x line is outside that range, and the override starts at 7, so 3.x is not held to it.
//   parse5       GHSA-wp8c-jm64-5g84 (patched 8.1.1); only jsdom, the test runners' browser, pulls it
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { atLeast, belowFloor, floorsFrom, versionsOf } from "./lib/lockfile-floor.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const lock = read("../pnpm-lock.yaml");
const overrides = JSON.parse(read("../package.json")).pnpm.overrides;
const floors = floorsFrom(overrides);

const entry = (name, version) => `  ${name}@${version}:\n    resolution: {integrity: sha512-x}\n`;
const fixture = (...copies) => `packages:\n\n${copies.map(([n, v]) => entry(n, v)).join("\n")}`;

describe("the lockfile holds no package below its patched version", () => {
  for (const name of ["ws", "cross-spawn", "minimatch", "domutils", "css-select", "parse5"]) {
    it(`${name}: every copy the overrides cover is at or above its first patched version`, () => {
      expect(versionsOf(lock, name).length).toBeGreaterThan(0);
      expect(
        belowFloor(
          lock,
          floors.filter((f) => f.name === name),
        ),
      ).toEqual([]);
    });
  }

  it("reads its floors from the overrides of package.json", () => {
    // An independent table: an override dropped or lowered in package.json turns this red, the file the fix edits cannot vouch for itself.
    const advisoryFloors = [
      { name: "ws", from: "7.0.0", floor: "7.5.14" },
      { name: "ws", from: "8.0.0", floor: "8.23.0" },
      { name: "cross-spawn", from: "7.0.0", floor: "7.1.1" },
      { name: "minimatch", from: "7.0.0", floor: "11.0.7" },
      { name: "domutils", from: "0.0.0", floor: "4.1.2" },
      { name: "css-select", from: "0.0.0", floor: "7.0.0" },
      { name: "parse5", from: "7.0.0", floor: "8.1.1" },
    ];
    const advisoryNames = new Set(advisoryFloors.map((f) => f.name));
    expect(floors.filter((f) => advisoryNames.has(f.name))).toEqual(expect.arrayContaining(advisoryFloors));
    expect(floors.filter((f) => advisoryNames.has(f.name))).toHaveLength(advisoryFloors.length);
  });

  it("flags a copy below its floor, on every major the override covers", () => {
    const old = fixture(["ws", "8.22.0"], ["cross-spawn", "7.0.6"], ["minimatch", "10.0.3"], ["minimatch", "9.0.5"]);
    const found = belowFloor(old, floors);
    expect(found).toHaveLength(4);
    expect(found).toEqual(
      expect.arrayContaining([
        { name: "ws", version: "8.22.0", floor: "8.23.0" },
        { name: "cross-spawn", version: "7.0.6", floor: "7.1.1" },
        { name: "minimatch", version: "10.0.3", floor: "11.0.7" },
        { name: "minimatch", version: "9.0.5", floor: "11.0.7" },
      ]),
    );
  });

  it("leaves a copy outside every override range alone, and accepts a patched one", () => {
    const fine = fixture(["minimatch", "3.1.5"], ["ws", "7.5.14"], ["ws", "8.23.0"], ["minimatch", "11.0.7"]);
    expect(belowFloor(fine, floors)).toEqual([]);
  });

  it("sees a prerelease or peer-suffixed key", () => {
    expect(versionsOf(fixture(["ws", "8.22.0-rc.1"]), "ws")).toEqual(["8.22.0-rc.1"]);
    expect(versionsOf("  'ws@8.22.0(x@1.0.0)':\n", "ws")).toEqual(["8.22.0"]);
  });

  it("compares versions numerically, not as text", () => {
    expect(atLeast("7.5.14", "7.5.9")).toBe(true);
    expect(atLeast("11.0.1", "11.0.7")).toBe(false);
    expect(atLeast("8.22.0-rc.1", "8.22.0")).toBe(false);
  });
});
