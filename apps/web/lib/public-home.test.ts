import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PublicHome } from "@/components/home/PublicHome";
import { HERO, SAMPLES } from "@/content/recorded-runs/samples.mjs";

import { failedFindings, homeReading, leaseExcerpt } from "./public-home";
import { recordedRun } from "./recorded-runs";

const ROOT = join(__dirname, "..");

describe("what the home shows of the recorded reading (krizaka-internal#8082)", () => {
  it("the failed findings come with the missing items first", () => {
    const findings = [
      { ruleId: "QUOTED", verdict: "FAIL", evidenceSpan: { quote: "renonce" } },
      { ruleId: "RESPECTED", verdict: "PASS", evidenceSpan: null },
      { ruleId: "MISSING-1", verdict: "FAIL", evidenceSpan: null },
      { ruleId: "UNSURE", verdict: "INSUFFICIENT_EVIDENCE", evidenceSpan: null },
      { ruleId: "MISSING-2", verdict: "FAIL" },
    ];
    expect(failedFindings(findings).map((f) => f.ruleId)).toEqual(["MISSING-1", "MISSING-2", "QUOTED"]);
    expect(homeReading("fr").findings.map((f) => f.id)).toEqual(["QC-LEASE-008", "QC-LEASE-014", "QC-LEASE-007"]);
  });

  it("the excerpt leaves out the title and the parties", () => {
    const text =
      "BAIL — avenue du Parc\nEntre Madame Roy (fictif),\n\net Monsieur Haddad (fictif).\n Durée : 12 mois. \nFin.\n";
    expect(leaseExcerpt(text)).toEqual(["Durée : 12 mois.", "Fin."]);
    const { lines } = homeReading("fr");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^Durée/);
    expect(lines.join("\n")).not.toMatch(/fictif|MODÈLE|Madame|Monsieur/);
  });

  it("reads the lease, the date and the hero's finding from the run the data names", () => {
    const run = recordedRun(HERO.run as "landlord");
    const { hero, lines, recordedAt } = homeReading("en");
    expect(recordedAt).toBe(run.recordedAt);
    expect(hero.id).toBe(HERO.rule);
    expect(SAMPLES.landlord.text).toContain(hero.quote);
    expect(lines.at(-1)).toContain(hero.quote);
  });

  it("names the rule in the page's language and says in which one its explanation is written", () => {
    const [fr, en] = [homeReading("fr").hero, homeReading("en").hero];
    expect(en.title).not.toBe(fr.title);
    expect(fr.explanationLanguage).toBe("fr");
    expect(en.explanation).toBe(fr.explanation);
    expect(en.explanationLanguage).toBe("fr");
  });
});

describe("what reads the home", () => {
  it("the journeys read the home by the ids it has", () => {
    const home = renderToStaticMarkup(createElement(PublicHome, { locale: "fr" }));
    const journey = readFileSync(join(ROOT, "e2e/journeys/lease-report-section-g.journey.mjs"), "utf8");
    const onHome = journey.slice(journey.indexOf("home.goto("));
    const ids = [...onHome.matchAll(/locator\("#([\w-]+)"\)/g)].map((m) => m[1]);
    expect(ids).toEqual(["proof"]);
    for (const id of ids) expect(home).toContain(`id="${id}"`);
    // The passage and the article it asserts are inside that figure.
    const proof = home.slice(home.indexOf('id="proof"'), home.indexOf("</figure>"));
    expect(onHome).toContain('locator("mark")');
    expect(proof).toMatch(/<mark[^>]*>renonce/);
    expect(onHome).toContain("art\\.");
    expect(proof).toMatch(/art\. 1936/);
  });

  it("the product-page template is gone from the app", () => {
    const sources = ["app", "components", "lib", "content"].flatMap((dir) =>
      readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /\.(tsx?|mjs|json|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name))
        .map((e) => relative(ROOT, join(e.parentPath, e.name))),
    );
    expect(sources).toContain("components/home/PublicHome.tsx");
    const template = /\bProductPage\b|product-page-data|product-page\.json|@\/lib\/product-page\b|\.\/product-page"/;
    expect(sources.filter((file) => template.test(readFileSync(join(ROOT, file), "utf8")))).toEqual([]);
  });
});
