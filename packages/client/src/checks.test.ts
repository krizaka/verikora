import { describe, expect, it } from "vitest";

import { DOCX_MIME, ODT_MIME } from "@verikora/core";

import { availableChecks, checkLabelKey, firstCheck, mustChooseLaw } from "./checks";

const doc = { kind: "lease", hasText: true, mimeType: "application/pdf" } as const;

describe("what a document can be checked for", () => {
  it("checks a lease against Québec's own rules, then its authenticity", () => {
    expect(availableChecks(doc, "QC")).toEqual([
      { studio: "compliance-check", jurisdiction: "QC" },
      { studio: "document-authenticity" },
    ]);
  });

  it.each([
    ["invoice", "qc-invoice"],
    ["contract", "qc-service-contract"],
  ] as const)("checks a %s against the %s ruleset", (kind, ruleset) => {
    expect(availableChecks({ ...doc, kind }, "QC")[0]).toEqual({
      studio: "compliance-check",
      jurisdiction: "QC",
      ruleset,
    });
  });

  it("offers only the authenticity check for a scan with no text layer", () => {
    expect(availableChecks({ ...doc, hasText: false }, "QC")).toEqual([{ studio: "document-authenticity" }]);
  });

  it("offers no authenticity check for a text file", () => {
    expect(availableChecks({ ...doc, mimeType: "text/plain" }, "QC")).toEqual([
      { studio: "compliance-check", jurisdiction: "QC" },
    ]);
  });

  it("offers no compliance check for another kind: no ruleset is in force for it, and the lease's rules are never its fallback", () => {
    expect(availableChecks({ ...doc, kind: "other" }, "QC")).toEqual([{ studio: "document-authenticity" }]);
  });

  it.each([DOCX_MIME, ODT_MIME] as const)("offers the authenticity check on %s, as the web does", (mimeType) => {
    expect(availableChecks({ ...doc, mimeType }, "QC")).toContainEqual({ studio: "document-authenticity" });
  });

  it("offers nothing for a text file without text", () => {
    expect(availableChecks({ ...doc, hasText: false, mimeType: "text/plain" }, "QC")).toEqual([]);
  });

  it("a lease check is sent under the account's law", () => {
    for (const jurisdiction of ["QC", "FR", "BE-WAL"] as const) {
      expect(firstCheck(doc, jurisdiction)).toEqual({ studio: "compliance-check", jurisdiction });
      expect(availableChecks(doc, jurisdiction)).toHaveLength(2);
    }
  });

  it("an account with no law of its own starts nothing by itself: each law is offered", () => {
    expect(firstCheck(doc, "ZZ")).toBeNull();
    expect(mustChooseLaw(availableChecks(doc, "ZZ"))).toBe(true);
    expect(availableChecks(doc, "ZZ").map((c) => ("jurisdiction" in c ? c.jurisdiction : null))).toEqual([
      "QC",
      "FR",
      "BE-WAL",
      null,
    ]);
  });

  it("does not offer a Québec ruleset to an account of another territory, as the web's catalogue", () => {
    expect(availableChecks({ ...doc, kind: "invoice" }, "FR")).toEqual([{ studio: "document-authenticity" }]);
    expect(firstCheck({ ...doc, kind: "invoice" }, "ZZ")).toMatchObject({ ruleset: "qc-invoice" });
  });

  it("names the law of a compliance check", () => {
    expect(checkLabelKey("compliance-check", "FR")).toBe("check.complianceUnder.FR");
    expect(checkLabelKey("document-authenticity", undefined)).toBe("check.authenticity");
  });
});
