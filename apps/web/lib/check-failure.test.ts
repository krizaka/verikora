import { readFileSync } from "node:fs";

import { DOCX_MIME, startAnalysis } from "@verikora/core";
import { describe, expect, it } from "vitest";

import {
  causeOf,
  FAILURE_CAUSES,
  failureOf,
  familyOf,
  FILE_FAMILIES,
  noTextKeyOf,
  RECOVERY,
  retryRequest,
} from "./check-failure";

const messages = (name: string) =>
  JSON.parse(readFileSync(new URL(`../messages/${name}.json`, import.meta.url), "utf8")).console.checkFailure as Record<
    string,
    Record<string, string> | string
  >;
// The engine room's words: a person never reads them (products first: Sovkora appears only as « Powered by »).
const ENGINE_WORDS = /sovkora|engine|moteur|run id|stack ?trace|exception/i;

describe("the credit given back is said in both languages (#3375)", () => {
  it.each(["en", "fr"])("has the sentence, without engine words (%s)", (lang) => {
    const text = messages(lang).creditRestored as string;
    expect(text.length, lang).toBeGreaterThan(10);
    expect(text, lang).not.toMatch(ENGINE_WORDS);
  });
});

describe("a failed check: the cause, in the person's words (krizaka-internal#1900)", () => {
  it.each([
    ["Sovkora finished without a report Verikora can read", "unreadable"],
    ["The run ended failed", "interrupted"],
    ["The run ended cancelled", "interrupted"],
    ["Sovkora refused the document as sent", "refused"],
    ["REPORT_SCHEMA: report.summary is required", "unreliable"],
    ["REPORT_CITATION: a cited passage is not in the document", "unreliable"],
    ["REPORT_WORDING: a refused word appears: fraud", "unreliable"],
    [null, "interrupted"],
  ] as const)("%s is %s", (error, cause) => {
    expect(causeOf(error)).toBe(cause);
  });

  it.each([
    ["INPUT_INVALID", "refused"],
    ["UNKNOWN_JURISDICTION", "refused"],
    ["UNKNOWN_RULESET", "refused"],
    ["NO_RULESET_FOR_DATE", "refused"],
    ["AS_OF_NOT_ISO", "refused"],
    ["NOT_CHECKABLE", "refused"],
    ["FIELD_NOT_JSON", "refused"],
    ["TEXT_TOO_LONG", "refused"],
    ["DOCUMENT_UNREADABLE", "unreadable"],
    ["DOCUMENT_MISSING", "unreadable"],
    ["TEXT_MISSING", "unreadable"],
    ["EXECUTOR_FAULT", "interrupted"],
    ["RuntimeError", "interrupted"],
    ["SOME_NEW_CODE", "interrupted"],
    ["EXECUTION_TIMEOUT_EXCEEDED", "interrupted"],
  ] as const)("Sovkora's coded failure %s is %s (krizaka-internal#3411)", (code, cause) => {
    expect(causeOf(code)).toBe(cause);
    expect(failureOf(code, { mimeType: "application/pdf", hasText: true }).key).toBe(`checkFailure.${cause}.pdf`);
  });

  it("reads a code only as a whole word, and never lets a word in a sentence beat a code", () => {
    expect(causeOf("Step 'compliance' failed: DOCUMENT_UNREADABLE")).toBe("unreadable");
    expect(causeOf("MY_INPUT_INVALID_X")).toBe("interrupted");
  });

  it("writes the message for the file's type: a scan is not a text file", () => {
    expect(familyOf({ mimeType: "application/pdf", hasText: false })).toBe("scan");
    expect(familyOf({ mimeType: "application/pdf", hasText: true })).toBe("pdf");
    expect(familyOf({ mimeType: DOCX_MIME, hasText: true })).toBe("office");
    expect(familyOf({ mimeType: "text/plain", hasText: true })).toBe("text");
    expect(familyOf({ mimeType: "image/png", hasText: false })).toBe("other");
  });

  it("never says « no text layer » about a text file", () => {
    for (const lang of ["en", "fr"]) {
      const text = (messages(lang).unreadable as Record<string, string>).text!;
      expect(text, lang).not.toMatch(/text layer|couche de texte|PDF/i);
    }
  });

  it("offers, for every cause, to try again and to choose another file", () => {
    for (const cause of FAILURE_CAUSES) {
      expect(RECOVERY[cause], cause).toEqual(expect.arrayContaining(["retry", "chooseFile"]));
    }
  });

  it.each(["en", "fr"])("has a true message without engine words for every cause x file type (%s)", (lang) => {
    const table = messages(lang);
    for (const cause of FAILURE_CAUSES) {
      for (const family of FILE_FAMILIES) {
        const text = (table[cause] as Record<string, string>)[family];
        expect(text, `${cause}.${family}`).toBeTruthy();
        expect(text, `${cause}.${family}`).not.toMatch(ENGINE_WORDS);
        expect(failureOf("x", { mimeType: "application/pdf", hasText: true }).key).toMatch(/^checkFailure\./);
      }
    }
    for (const word of ["retry", "chooseFile", "title"]) {
      expect(table[word], word).toBeTruthy();
    }
  });
});

describe("the retry runs the same check again", () => {
  it("keeps the Studio and the ruleset it was started with", () => {
    expect(retryRequest({ studio: "document-authenticity", inputs: {} }, "2026-10-31")).toEqual({
      studio: "document-authenticity",
    });
    expect(
      retryRequest({ studio: "compliance-check", inputs: { jurisdiction: "QC", ruleset: "qc-invoice" } }, "2026-10-31"),
    ).toEqual({
      studio: "compliance-check",
      jurisdiction: "QC",
      asOf: "2026-10-31",
      ruleset: "qc-invoice",
    });
    expect(
      retryRequest({ studio: "compliance-check", inputs: { jurisdiction: "QC" } }, "2026-10-31"),
    ).not.toHaveProperty("ruleset");
  });

  it.each(["QC", "FR", "BE-WAL"])("keeps the law of the failed check, and the server accepts it (%s)", (law) => {
    const inputs = { jurisdiction: law, asOf: "2026-12-25" };
    const request = retryRequest({ studio: "compliance-check", inputs }, "2026-12-26");
    expect(request).toEqual({ studio: "compliance-check", jurisdiction: law, asOf: "2026-12-26" });
    expect(startAnalysis.parse(request)).toEqual(request);
  });

  it.each([{}, { jurisdiction: "" }, { jurisdiction: "ZZ" }] as Record<string, string>[])(
    "invents no law when the failed check holds none (%o)",
    (inputs) => {
      expect(retryRequest({ studio: "compliance-check", inputs }, "2026-12-26")).toBeNull();
    },
  );
});

describe("the « no text » message names the file's real type", () => {
  it("maps a media type to the message of its family, a closed set, « this file » for the rest", () => {
    expect(noTextKeyOf("application/pdf")).toBe("document.noText.pdf");
    expect(noTextKeyOf("text/plain")).toBe("document.noText.text");
    expect(noTextKeyOf("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(
      "document.noText.office",
    );
    expect(noTextKeyOf("application/vnd.oasis.opendocument.text")).toBe("document.noText.office");
    expect(noTextKeyOf("image/png")).toBe("document.noText.other");
  });

  it("says PDF only for a PDF, in both languages", () => {
    for (const name of ["fr", "en"]) {
      const file = JSON.parse(readFileSync(new URL(`../messages/${name}.json`, import.meta.url), "utf8"));
      const t = file.console.document.noText as Record<"pdf" | "text" | "office" | "other", string>;
      expect(t.pdf).toMatch(/PDF/);
      for (const k of ["text", "office", "other"] as const) {
        expect(t[k]).not.toMatch(/PDF/);
      }
    }
  });
});

describe("a report that failed the contract says which check it failed (krizaka-internal#3378)", () => {
  it.each(["REPORT_SCHEMA", "REPORT_CITATION", "REPORT_WORDING"])("%s has a message in both languages", (code) => {
    const file = { mimeType: "application/pdf", hasText: true };
    expect(failureOf(`${code}: detail`, file).key).toBe(`checkFailure.report.${code}`);
    for (const lang of ["en", "fr"]) {
      const text = (messages(lang).report as Record<string, string>)[code];
      expect(text, `${lang} ${code}`).toBeTruthy();
      expect(text, `${lang} ${code}`).not.toMatch(ENGINE_WORDS);
    }
  });
  it("offers to try again and to choose another file", () => {
    expect(failureOf("REPORT_WORDING: x", { mimeType: "text/plain", hasText: true }).actions).toEqual(
      expect.arrayContaining(["retry", "chooseFile"]),
    );
  });
});
