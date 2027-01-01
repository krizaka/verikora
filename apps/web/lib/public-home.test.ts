import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { type ComplianceReport, reportOf, sovkoraRun } from "@verikora/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PublicHome } from "@/components/home/PublicHome";
import { HOME_EXAMPLES, type HomeExampleSource } from "@/content/home-examples";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import { homeReading, shortReference } from "./public-home";
import { llmsText, pageMetadata, siteJsonLd } from "./seo";

const ROOT = join(__dirname, "..");
const LOCALES = ["fr", "en"] as const;
const flat = (text: string) => text.replaceAll(/\s+/g, " ").trim();
const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

interface Proof {
  recordedAt: string;
  document: { text: string };
  run: { outputs: { key: string; value: string }[] };
}
const recorded = (source: HomeExampleSource) => {
  const proof = source.proof as Proof;
  const report = reportOf("compliance-check", sovkoraRun.parse(proof.run).outputs) as ComplianceReport;
  return { proof, report };
};
/** The same recording with its report changed: what the home must follow. */
function rerun(source: HomeExampleSource, change: (report: ComplianceReport) => void): HomeExampleSource {
  const proof = structuredClone(source.proof) as Proof;
  for (const output of proof.run.outputs.filter((o) => o.key === "report")) {
    const report = JSON.parse(output.value) as ComplianceReport;
    change(report);
    output.value = JSON.stringify(report);
  }
  return { ...source, proof };
}

/** Every tab of the page in this language says what its own recording says. */
function expectTabsOf(locale: (typeof LOCALES)[number]) {
  const { examples } = homeReading(locale);
  expect(examples.map((e) => e.id)).toEqual(["contract", "invoice", "lease"]);
  for (const [i, example] of examples.entries()) {
    const { proof, report } = recorded(HOME_EXAMPLES[i]!);
    const text = flat(proof.document.text);
    const failed = report.findings.filter((f) => f.verdict === "FAIL");
    const shown = failed.length > 0 ? failed : report.findings.filter((f) => f.verdict === "PASS");
    expect(example.recordedAt).toBe(proof.recordedAt);
    expect(example.count).toBe(shown.length);
    expect(example.total).toBe(report.findings.length);
    expect(example.respected).toBe(failed.length === 0);
    expect(example.findings).toHaveLength(Math.min(3, shown.length));
    expect(example.rest).toBe(shown.length - example.findings.length);
    for (const line of [example.title, ...example.lines]) {
      expect(text).toContain(line);
    }
    for (const finding of example.findings) {
      const source = shown.find((f) => f.ruleId === finding.id);
      expect(source).toBeDefined();
      expect(finding.quote).toBe(source?.evidenceSpan?.quote ? flat(source.evidenceSpan.quote) : null);
      expect(source?.citation).toContain(finding.reference);
      if (finding.quote) {
        expect(example.lines.some((line) => line.includes(finding.quote!))).toBe(true);
      }
    }
  }
  // The title's last word follows the tab: one signs a contract and a lease, one pays an invoice.
  const words = { fr, en }[locale].publicHome.examples;
  expect(words.contract.word).toBe(words.lease.word);
  expect(words.invoice.word).not.toBe(words.contract.word);
}

describe("what the home shows of the recorded runs (krizaka-internal#8652)", () => {
  it("each tab shows its recorded run", () => {
    for (const locale of LOCALES) {
      expectTabsOf(locale);
    }
  });

  it("the counts come from the recorded runs", () => {
    const [contract, invoice, lease] = HOME_EXAMPLES as [HomeExampleSource, HomeExampleSource, HomeExampleSource];
    const changed = homeReading("fr", [
      rerun(contract, (r) => {
        for (const f of r.findings) {
          f.verdict = "PASS";
        }
      }),
      rerun(invoice, (r) => {
        r.findings[0]!.verdict = "FAIL";
      }),
      rerun(lease, (r) => {
        r.findings.pop();
      }),
    ]).examples;
    expect(changed.map((e) => [e.count, e.total, e.respected])).toEqual([
      [4, 4, true],
      [1, 8, false],
      [5, 9, false],
    ]);
    expect(homeReading("fr").examples.map((e) => [e.count, e.total])).toEqual([
      [3, 4],
      [8, 8],
      [6, 10],
    ]);
    for (const m of [fr, en]) {
      expect(strings(m.publicHome).filter((s) => /\d/.test(s))).toEqual([]);
    }
  });

  it("a run that is not a finished recording fails the build", () => {
    const [contract] = HOME_EXAMPLES as [HomeExampleSource];
    const failed = structuredClone(contract.proof) as { run: { status: string } };
    failed.run.status = "FAILED";
    expect(() => homeReading("fr", [{ ...contract, proof: failed }])).toThrow(/contract/);
    expect(() => homeReading("fr", [{ ...contract, proof: {} }])).toThrow();
  });

  it("the signature line is drawn only when the run says there is no signature", () => {
    const unsigned = (sources?: readonly HomeExampleSource[]) =>
      homeReading("fr", sources).examples.map((e) => e.unsigned);
    expect(unsigned()).toEqual([true, false, false]);
    const signed = rerun(HOME_EXAMPLES[0]!, (r) => {
      for (const f of r.findings) {
        if (f.ruleId === HOME_EXAMPLES[0]!.signatureRule) {
          f.verdict = "PASS";
        }
      }
    });
    expect(unsigned([signed])).toEqual([false]);
  });

  it("no excerpt names a person, even an invented one", () => {
    const lines = homeReading("fr").examples.flatMap((e) => [e.title, ...e.lines]);
    expect(lines.join("\n")).not.toMatch(/Monsieur|Madame|Tremblay|Gagnon|fictives/);
  });

  it("the findings speak the page's language", () => {
    const [french, english] = LOCALES.map((l) => homeReading(l).examples.flatMap((e) => e.findings));
    for (const [i, finding] of french!.entries()) {
      expect(english![i]!.id).toBe(finding.id);
      expect(english![i]!.title).not.toBe(finding.title);
      expect(english![i]!.text).not.toBe(finding.text);
    }
  });

  it("a reference is the article, without the ruleset's gloss", () => {
    expect(shortReference("Loi A (L.R.C. 1985, ch. C-42), art. 14.1(2) et (3) (céder n'emporte pas)")).toBe(
      "Loi A (L.R.C. 1985, ch. C-42), art. 14.1(2) et (3)",
    );
    expect(shortReference("Règlement (TPS/TVH), DORS/91-45, art. 3 (le numéro) ; format : ARC")).toBe(
      "Règlement (TPS/TVH), DORS/91-45, art. 3",
    );
    expect(shortReference("C.c.Q., art. 1904, al. 1")).toBe("C.c.Q., art. 1904, al. 1");
  });

  it("the home does not say documents stay on the device", () => {
    for (const [locale, m] of [
      ["fr", fr],
      ["en", en],
    ] as const) {
      const read = [
        renderToStaticMarkup(createElement(PublicHome, { locale })),
        ...strings([m.publicHome, m.landing, m.meta]),
      ].join("\n");
      expect(read).not.toMatch(/sur vos appareils|on your devices?/i);
    }
  });

  it("the home, its metadata, llms.txt and its structured data promise no erasure", () => {
    for (const [locale, m] of [
      ["fr", fr],
      ["en", en],
    ] as const) {
      const read = [
        renderToStaticMarkup(createElement(PublicHome, { locale })),
        ...strings([m.publicHome, m.landing, m.meta]),
        JSON.stringify([pageMetadata(locale, "home"), siteJsonLd(locale)]),
        llmsText(),
      ].join("\n");
      expect(read).not.toMatch(/effac|eras(e|ing|ure)|supprim|delet/i);
    }
  });
});

describe("what reads the home", () => {
  it("the journeys read the home by the ids it has", () => {
    const home = renderToStaticMarkup(createElement(PublicHome, { locale: "fr" }));
    const journey = readFileSync(join(ROOT, "e2e/journeys/lease-report-section-g.journey.mjs"), "utf8");
    const onHome = journey.slice(journey.indexOf("home.goto("));
    const ids = [...onHome.matchAll(/locator\("#([\w-]+)"\)/g)].map((m) => m[1]);
    expect(ids).toEqual(["proof"]);
    // The passage and the article it asserts are inside that figure.
    const proof = home.slice(home.indexOf('id="proof"'), home.indexOf("</figure>"));
    expect(onHome).toContain('locator("mark").first()');
    expect(proof).toMatch(/<mark>/);
    expect(onHome).toContain("art\\.");
    expect(proof).toMatch(/art\. \d+/);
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
