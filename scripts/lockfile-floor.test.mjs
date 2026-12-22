// Guard (krizaka-internal#7486): no copy of ws, cross-spawn or minimatch in the lockfile sits below the first version
// that patches its open high or critical advisory. A `floor` applies to the copies whose major is `from` or later.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FLOORS = [
  { name: "ws", major: 7, floors: { 7: "7.5.14", 8: "8.23.0" } }, // GHSA-37g9-w4hg-h9qr
  { name: "cross-spawn", major: 7, floors: { 7: "7.1.1" } }, // GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f
  { name: "minimatch", major: 7, floors: { 11: "11.0.7" } }, // GHSA-cf2h-pxjq-68xw (the 3.x copy is a different line)
];

const lock = readFileSync(new URL("../pnpm-lock.yaml", import.meta.url), "utf8");

/** Every resolved version of a package, from the `packages:` keys (`  name@1.2.3:`). */
export function versionsOf(name) {
  const keys = lock.matchAll(/^ {2}'?([^@\s'][^@\s']*)@(\d+\.\d+\.\d+)(?:\([^:]*\))?'?:\s*$/gm);
  return [...new Set([...keys].filter((m) => m[1] === name).map((m) => m[2]))];
}

const parse = (v) => v.split(".").map(Number);
const atLeast = (v, floor) => {
  const [a, b] = [parse(v), parse(floor)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

describe("the lockfile holds no package below its patched version", () => {
  for (const { name, floors } of FLOORS) {
    it(`${name}: every copy is at or above its first patched version`, () => {
      const versions = versionsOf(name);
      expect(versions.length).toBeGreaterThan(0);
      const below = versions.filter((v) => {
        const floor = floors[parse(v)[0]];
        return floor !== undefined && !atLeast(v, floor);
      });
      expect(below).toEqual([]);
    });
  }

  it("compares versions numerically, not as text", () => {
    expect(atLeast("7.5.14", "7.5.9")).toBe(true);
    expect(atLeast("11.0.1", "11.0.7")).toBe(false);
  });
});
