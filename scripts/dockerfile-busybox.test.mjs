import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dockerfile = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../deploy/docker/Dockerfile"), "utf8");

// The image scan flags busybox older than 1.37.0-r35: the `apk upgrade` line must name the fixed version, so the layer is rebuilt
// whatever the cache holds (krizaka-internal#6390).
describe("deploy/docker/Dockerfile busybox pin", () => {
  it("asks apk for busybox 1.37.0-r35 or newer on the upgrade line", () => {
    const line = dockerfile.split("\n").find((l) => l.startsWith("RUN apk upgrade"));
    expect(line).toBeDefined();
    const match = /busybox>=1\.37\.0-r(\d+)/.exec(line ?? "");
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBeGreaterThanOrEqual(35);
  });
});
