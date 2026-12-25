// The journey catalogue (ADR-017, krizaka/.github#423): every journey file has a row, every row a file, every row is a good
// journey of a persona of the seeded cast, none is over its budget on paper, and no Playwright config retries.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { castOf } from "@krizaka/org";
import { PERSONA_DEMO_LANDLORD } from "./demo-documents/index.mjs";
import { assertNoRetries, budgetProblem, checkCatalogue, validateJourney } from "@krizaka/page-audit/journey";

const DIR = new URL("../apps/web/e2e/journeys/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("journeys.json", DIR), "utf8"));
const files = readdirSync(DIR);
// The cast, and the landlord demo persona (seeded next to it, never an administrator: scripts/demo-seed).
const cast = [...castOf("verikora").map((p) => p.id), PERSONA_DEMO_LANDLORD.key];

describe("the journey catalogue of Verikora", () => {
  it("has a row for every journey file and a file for every row", () => {
    expect(checkCatalogue({ files, index })).toEqual([]);
  });
  it("lists good journeys of the seeded cast", () => {
    for (const row of index) expect(validateJourney(row, { cast })).toEqual([]);
  });
  it("runs a smoke journey on every pull request", () => {
    expect(index.some((j) => j.tags?.includes("smoke"))).toBe(true);
  });
  it("states a budget the kit can judge", () => {
    for (const row of index) expect(budgetProblem(row, 1000)).toBeUndefined();
  });
  it("never retries a journey (a flake is a bug)", async () => {
    const { default: config } = await import("../apps/web/e2e/journeys/playwright.config.mjs");
    expect(() => assertNoRetries(config)).not.toThrow();
  });
  // A click or a file given before the page is hydrated is lost (krizaka-internal#7414): these journeys wait on the page's state first.
  const waitsForHydration = (id) => {
    const source = readFileSync(new URL(`${id}.journey.mjs`, DIR), "utf8");
    expect(source).toContain("whenHydrated");
    expect(source).not.toContain('waitForLoadState("networkidle")');
  };
  it("visitor-to-sign-in waits for the page to be hydrated before it clicks", () => {
    waitsForHydration("visitor-to-sign-in");
  });
  // No public page shows a price (krizaka-internal#7637): the visitor goes from the home straight to the sign-in.
  it("visitor-to-sign-in opens no prices page", () => {
    const row = index.find((j) => j.id === "visitor-to-sign-in");
    expect(row.steps).toEqual([
      "open the home as a visitor",
      "choose « Se connecter »",
      "sign in as Eric and reach the app",
    ]);
    const source = readFileSync(new URL("visitor-to-sign-in.journey.mjs", DIR), "utf8");
    expect(source).toContain('getByRole("link", { name: "Se connecter" })');
    expect(`${row.promise} ${source}`).not.toMatch(/pric|tarif/i);
  });
  it("upgrade-from-home waits for the page to be hydrated before it clicks", () => {
    waitsForHydration("upgrade-from-home");
  });
  // An in-app navigation keeps <html> and its `data-motion="ready"`: a second wait there would pass at once and prove nothing.
  it("upgrade-from-home waits for hydration once, on the page it loads, never after an in-app navigation", () => {
    const source = readFileSync(new URL("upgrade-from-home.journey.mjs", DIR), "utf8");
    expect(source.match(/await whenHydrated\(page\)/g)).toHaveLength(1);
    expect(source.indexOf("await whenHydrated(page)")).toBeLessThan(source.indexOf('getByTestId("credits")'));
  });
  it("invoice-by-role waits for the page to be hydrated before it drops", () => {
    waitsForHydration("invoice-by-role");
  });
  it("start-a-check waits for the page to be hydrated before it drops", () => {
    waitsForHydration("start-a-check");
  });
  it("lease-report-section-g reads the home's proof in its hero's figure, not a compliance-report the home no longer has", () => {
    const source = readFileSync(new URL("lease-report-section-g.journey.mjs", DIR), "utf8");
    const homePart = source.slice(source.indexOf("home.goto("));
    expect(homePart).toContain('locator("#proof")');
    expect(homePart).not.toContain("compliance-report");
  });
  // krizaka-internal#7414: the same bytes dropped twice by one account are a duplicate, which opens nothing by itself (#3986).
  it("a journey that drops a file gives it new bytes and reads the upload's answer (no bare setInputFiles)", () => {
    for (const id of ["invoice-by-role", "start-a-check"]) {
      const source = readFileSync(new URL(`${id}.journey.mjs`, DIR), "utf8");
      expect(source, id).toContain("dropFile(");
      expect(source, id).not.toContain("setInputFiles");
    }
    expect(readFileSync(new URL("start-a-check.journey.mjs", DIR), "utf8")).toContain("asNewFile(");
  });
  // krizaka-internal#7414: the wait for `POST /api/documents/{id}` counted the drop and the reading of the file in its 30 s; it starts at the click that names the document.
  it("start-a-check listens for the start request at the click that names the document, not before the drop", () => {
    const source = readFileSync(new URL("start-a-check.journey.mjs", DIR), "utf8");
    const named = source.slice(source.indexOf("Eric names the document"));
    expect(named.indexOf("startRequest(page")).toBeGreaterThan(named.indexOf("check-kind-question"));
  });
  // krizaka-internal#7664: naming « Bail » sent no start (three lease jurisdictions offered); a missing start says so, not a bare timeout.
  it("start-a-check names the cause when the start request never comes", () => {
    const source = readFileSync(new URL("start-a-check.journey.mjs", DIR), "utf8");
    expect(source).toContain("krizaka-internal#7664");
    expect(source).not.toMatch(/startRequest\(page\)/);
  });
});
