import { describe, expect, it } from "vitest";

import { readingRefusalLine } from "./reading-line";

const say = (key: string, vars?: Record<string, string | number>) => `${key}|${vars?.check ?? ""}`;
const refused = (reason: string) => ({ verdict: "refused" as const, reason, label: null, found: null, expected: null });

describe("readingRefusalLine", () => {
  it("names the catalogue entry of a known failed check", () => {
    expect(readingRefusalLine(refused("AMOUNTS_MISSING"), say)).toContain("document.readingRefused");
    expect(say("document.readingChecks.AMOUNTS_MISSING")).toBeTruthy();
  });

  it("reads a code the catalogue does not know as the reader not being sure, never a missing key", () => {
    const keys: string[] = [];
    readingRefusalLine(refused("SOMETHING_OLD"), (k) => (keys.push(k), k));
    expect(keys).toContain("document.readingChecks.LOW_CONFIDENCE");
    expect(keys).not.toContain("document.readingChecks.SOMETHING_OLD");
  });

  it("says nothing for a trusted reading", () => {
    expect(readingRefusalLine({ ...refused("X"), verdict: "trusted" }, say)).toBeNull();
  });
});
