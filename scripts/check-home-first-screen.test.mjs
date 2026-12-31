import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";

import { GAP_MAX_PX, MEASURE, PAGES, problemsOf, VIEWPORTS } from "./check-home-first-screen.mjs";

const measure = (patch = {}) => ({
  path: "/fr",
  width: 390,
  height: 844,
  theme: "dark",
  barBottom: 114,
  contentTop: 198,
  h1Bottom: 270,
  stateBottom: 432,
  actionBottom: 503,
  clauseBottom: 742,
  ...patch,
});
const DESKTOP = { width: 1440, height: 900 };

describe("the home's first screen (krizaka-internal#8082)", () => {
  it("is quiet when the hero starts under the bar, within the home's own spacing", () => {
    assert.deepEqual(problemsOf(measure()), []);
    assert.deepEqual(problemsOf(measure({ contentTop: 114 + GAP_MAX_PX })), []);
    assert.deepEqual(problemsOf(measure({ ...DESKTOP, clauseBottom: 1200 })), []);
  });
  it("names a hero hidden under the bar, a void above it and a page without a bar or a hero", () => {
    assert.match(problemsOf(measure({ contentTop: 100 }))[0], /starts 14 px above the bar's bottom/);
    assert.match(problemsOf(measure({ contentTop: 114 + GAP_MAX_PX + 20 }))[0], /a void of 132 px under the bar/);
    assert.match(problemsOf(measure({ barBottom: null }))[0], /no bar or no hero/);
    assert.match(problemsOf(measure({ contentTop: null }))[0], /no bar or no hero/);
  });
  it("holds the h1, the state, the action and the quoted clause within a phone's first screen", () => {
    const parts = {
      h1Bottom: "the h1",
      stateBottom: "the state",
      actionBottom: "the action",
      clauseBottom: "the quoted clause",
    };
    for (const [key, name] of Object.entries(parts)) {
      assert.deepEqual(problemsOf(measure({ [key]: 844 })), []);
      assert.deepEqual(problemsOf(measure({ [key]: 1000 })), [
        `/fr @390 dark: ${name} is not within the first 844 px (bottom 1000)`,
      ]);
      assert.deepEqual(problemsOf(measure({ [key]: null })), [
        `/fr @390 dark: ${name} is not within the first 844 px (bottom none)`,
      ]);
      assert.deepEqual(problemsOf(measure({ ...DESKTOP, [key]: 5000 })), []);
    }
  });
  it("measures the hero's own parts, the state and the figure by the ids the home has", () => {
    const home = ["HomeOpening.tsx", "PublicHome.tsx"]
      .map((file) => readFileSync(new URL(`../apps/web/components/home/${file}`, import.meta.url), "utf8"))
      .join("\n");
    assert.ok(MEASURE.includes("#proof mark") && home.includes('id="proof"'));
    assert.ok(MEASURE.includes("hero-status") && home.includes('data-testid="hero-status"'));
  });
  it("names a floating bar that covers the notice (verikora#449)", () => {
    assert.match(
      problemsOf(measure({ chromeOverlaps: ["div.kz-environment-notice / div.fixed.top-3"] }))[0],
      /top chrome chromeOverlaps/,
    );
    assert.deepEqual(problemsOf(measure({ chromeOverlaps: [] })), []);
  });
  it("walks both languages, a phone and a desktop", () => {
    assert.deepEqual(PAGES, ["/fr", "/en"]);
    assert.deepEqual(
      VIEWPORTS.map((v) => v.width),
      [390, 1280, 1600],
    );
  });
});
