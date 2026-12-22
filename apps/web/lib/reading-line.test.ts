import { describe, expect, it } from "vitest";

import en from "../messages/console/en.json";
import fr from "../messages/console/fr.json";
import { READING_FAILURE } from "./ocr/reading-check";
import { readingRefusalLine } from "./reading-line";

const say = (key: string, vars?: Record<string, string | number>) => `${key}|${vars?.check ?? ""}`;
const refused = (reason: string) => ({ verdict: "refused" as const, reason, label: null, found: null, expected: null });

describe("readingRefusalLine", () => {
  it("names the catalogue entry of a known failed check", () => {
    expect(readingRefusalLine(refused("AMOUNTS_MISSING"), say, "en")).toContain("document.readingRefused");
  });

  it.each([
    ["en", en],
    ["fr", fr],
  ])("every failed check has its sentence in the %s console catalogue", (_locale, catalogue) => {
    const sentences: Record<string, string> = catalogue.console.document.readingChecks;
    for (const code of Object.values(READING_FAILURE)) expect(sentences[code], code).toBeTruthy();
  });

  it("reads a code the catalogue does not know as the reader not being sure, never a missing key", () => {
    const keys: string[] = [];
    readingRefusalLine(refused("SOMETHING_OLD"), (k) => (keys.push(k), k), "en");
    expect(keys).toContain("document.readingChecks.LOW_CONFIDENCE");
    expect(keys).not.toContain("document.readingChecks.SOMETHING_OLD");
  });

  it.each([
    ["en", "51.49", "57.49"],
    ["fr", "51,49", "57,49"],
  ])("writes the amounts in the %s number format", (locale, found, expected) => {
    const vars: Record<string, string | number>[] = [];
    readingRefusalLine(
      { ...refused("TOTALS_DO_NOT_ADD"), found: 5149, expected: 5749 },
      (_k, v) => (vars.push(v ?? {}), ""),
      locale,
    );
    expect(vars[0]).toMatchObject({ found, expected });
  });

  it("says nothing for a trusted reading", () => {
    expect(readingRefusalLine({ ...refused("X"), verdict: "trusted" }, say, "en")).toBeNull();
  });
});
