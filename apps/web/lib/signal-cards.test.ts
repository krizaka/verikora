import { PDF_NOT_EXAMINED, PDF_SIGNAL_VARIANTS, type PdfSignalId } from "@verikora/core";
import { describe, expect, it } from "vitest";

import en from "../messages/en.json";
import fr from "../messages/fr.json";
import { mayIndicateOf, observationOf, pdfNotExaminedOf, sayFrom, VERDICT_WORDS } from "./signal-cards";

const tables = { en: sayFrom(en.console.analysis.traces), fr: sayFrom(fr.console.analysis.traces) };
const ids = Object.keys(PDF_SIGNAL_VARIANTS) as PdfSignalId[];
const cases = ids.flatMap((signalId) => PDF_SIGNAL_VARIANTS[signalId].map((variant) => ({ signalId, variant })));

describe("the words of the PDF signals (PDF-REV-002, PDF-META-005, PDF-LAYER-001, PDF-FONT-002)", () => {
  it.each(cases.flatMap((c) => (["en", "fr"] as const).map((lang) => ({ ...c, lang }))))(
    "$signalId $variant has its $lang sentence and its ordinary explanation",
    ({ signalId, variant, lang }) => {
      const say = tables[lang];
      const signal = { signalId, variant, observation: "own", mayIndicate: "own" };
      expect(observationOf(say, signal)).not.toBe("own");
      expect(observationOf(say, signal).length).toBeGreaterThan(40);
      expect(mayIndicateOf(say, signal)).not.toBe("own");
      expect(mayIndicateOf(say, signal)).toMatch(
        lang === "en"
          ? /signature|form|stamp|template|converter|editor/i
          : /signature|formulaire|tampon|gabarit|convertisseur|éditeur/i,
      );
    },
  );

  it("never uses a verdict word, a score or a percent sign, in either language", () => {
    for (const lang of ["en", "fr"] as const) {
      for (const c of cases) {
        const signal = { ...c, observation: "", mayIndicate: "" };
        expect(observationOf(tables[lang], signal)).not.toMatch(VERDICT_WORDS);
        expect(mayIndicateOf(tables[lang], signal)).not.toMatch(VERDICT_WORDS);
      }
      for (const id of PDF_NOT_EXAMINED) {
        expect(tables[lang](`notExaminedItems.${id}`)).not.toMatch(VERDICT_WORDS);
      }
    }
  });

  it("catches the verdict words the card may never use", () => {
    for (const word of ["forged", "fake", "fraud", "falsifié", "faux", "trafiqué", "score", "12 %"]) {
      expect(`a ${word} b`).toMatch(VERDICT_WORDS);
    }
  });

  it("keeps the engine's own words for a signal that is not one of these", () => {
    const own = { signalId: "PDF-ID-001", observation: "engine words", mayIndicate: "engine ordinary" };
    expect(observationOf(tables.en, own)).toBe("engine words");
    expect(mayIndicateOf(tables.en, own)).toBe("engine ordinary");
  });

  it("lists what a PDF reading does not examine, in both languages, only when a PDF signal is there", () => {
    const signals = [{ signalId: "PDF-FONT-002" }];
    expect(pdfNotExaminedOf(tables.en, signals)).toHaveLength(PDF_NOT_EXAMINED.length);
    expect(pdfNotExaminedOf(tables.fr, signals).join(" ")).toContain("pages qui sont une image");
    expect(pdfNotExaminedOf(tables.en, [{ signalId: "IMG-META-001" }])).toEqual([]);
  });
});
