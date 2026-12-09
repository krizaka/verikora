import { describe, expect, it } from "vitest";

import { getDictionary, LOCALES } from "./i18n";
import { type LeaseReading, leaseReadingFor, parseLeaseReadings, READING_LIMITS } from "./lease-reading";

const reading = (over: Partial<LeaseReading> = {}): LeaseReading => ({
  locale: "en",
  seconds: 181,
  capturedAt: "2026-12-09T10:00:00.000Z",
  files: {
    webm: "sites/verikora/demo/lease-reading-en.0123456789.webm",
    mp4: "sites/verikora/demo/lease-reading-en.0123456789.mp4",
    poster: "sites/verikora/demo/lease-reading-en.0123456789.jpg",
  },
  captions: {
    en: "sites/verikora/demo/lease-reading-en.0123456789.en.vtt",
    fr: "sites/verikora/demo/lease-reading-en.0123456789.fr.vtt",
  },
  ...over,
});

describe("the public reading of the sample lease (verikora#4814)", () => {
  it("shows the reading recorded in the page's language, and nothing when there is none", () => {
    const fr = reading({ locale: "fr" });
    expect(leaseReadingFor("en", [fr])).toBeUndefined();
    expect(leaseReadingFor("fr", [fr, reading()])).toBe(fr);
  });

  it("accepts a reading with English and French captions and a length of about three minutes", () => {
    const parsed = parseLeaseReadings({ cdn: "https://cdn.example", readings: [reading()] });
    expect(parsed.readings).toHaveLength(1);
    expect(READING_LIMITS.minSeconds).toBe(150);
    expect(READING_LIMITS.maxSeconds).toBe(210);
  });

  it.each([
    ["a reading with no French captions", { captions: { en: reading().captions.en } }],
    ["a reading of 20 seconds, not a reading of the lease", { seconds: 20 }],
    ["a caption that is not a hashed .vtt file under the demo folder", { captions: { en: "x.vtt", fr: "y.vtt" } }],
  ])("refuses %s", (_name, over) => {
    expect(() => parseLeaseReadings({ cdn: "https://cdn.example", readings: [reading(over as never)] })).toThrow();
  });

  it.each(LOCALES)("says in %s that it is a fictitious lease read by a tool, not legal advice", (locale) => {
    const words = getDictionary(locale).download.leaseReading;
    expect(words.title).not.toBe("");
    expect(words.body).toMatch(locale === "en" ? /fictitious/i : /fictif/i);
    expect(words.body).toMatch(locale === "en" ? /lawyer/i : /avocat/i);
  });
});
