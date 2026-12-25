import { DOCX_MIME } from "@verikora/core";
import { describe, expect, it, vi } from "vitest";

import { keptInputs, runInputs, searchText, startAnalysis, startKey } from "./analyses";
import { checkUpload, documentStatus, needsAttention, safeFilename, titleOf } from "./documents";
import { normaliseText } from "./pdf-text";
import { cleanPdf } from "./preflight/fixtures";
import { normaliseQuery, passageHtml } from "./search";
import { createAnalysisEngine, useSovkoraClient } from "./sovkora";
import { DOCUMENT_ID, held, holdLease, RUN_ID } from "./test-start";

vi.mock("./db", async (original) => {
  const { query, transaction } = await import("./test-start");
  return { ...(await original<typeof import("./db")>()), query, transaction };
});

const LEASE = "CONTRAT DE LOCATION\nDépôt de garantie : 2 550 €.";
const pdf = (n: number) => Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(n)]);

describe("an image-only invoice is never checked on a guess (krizaka-internal#4133)", () => {
  const request = { studio: "compliance-check", jurisdiction: "QC" } as const;
  const photo = {
    kind: "ocr",
    engine: "tesseract",
    confidence: 78,
    photos: 1,
    lowConfidence: false,
    origin: null,
  } as const;
  const base = { mimeType: "application/pdf", content: pdf(10) };

  it("stops with TEXT_NOT_READ when the amounts of a photo were lost, instead of reporting « taxes absent »", () => {
    const text =
      "Runway AI receipt\nDate paid: Nov 14, 2026\nSubtotal\nQST (9.975%)\nGST (5%)\nTotal USD\nThank you for your business";
    expect(() => runInputs(request, { ...base, text, textSource: photo, kind: "invoice" })).toThrow(
      expect.objectContaining({ body: expect.objectContaining({ code: "TEXT_NOT_READ" }) }),
    );
  });

  it("lets a trusted lease photo with a short « Taxes » line and no amount reach the rules: the gate uses the document's kind", () => {
    const text =
      "Bail residentiel\nLe locataire paie le loyer le premier du mois.\nTaxes\nSignature du locateur et du locataire";
    const trusted = {
      ...photo,
      reading: { verdict: "trusted", reason: null, label: null, found: null, expected: null },
    } as const;
    expect(runInputs(request, { ...base, text, textSource: trusted, kind: "lease" })).toMatchObject({ document: text });
    expect(runInputs(request, { ...base, text, textSource: trusted })).toMatchObject({ document: text });
  });

  it("stops with TEXT_NOT_READ on a PDF with a few stray characters and no real text layer", () => {
    expect(() => runInputs(request, { ...base, text: "1" })).toThrow(
      expect.objectContaining({ body: expect.objectContaining({ code: "TEXT_NOT_READ" }) }),
    );
  });

  it("never runs on a reading the check refused when it was read, whatever the text says now", () => {
    const text =
      "Runway AI receipt\nDate paid: Nov 14, 2026\nSubtotal $50.00\nQST (9.975%) $4.99\nGST (5%) $2.50\nTotal $57.49 USD";
    const refused = {
      ...photo,
      reading: { verdict: "refused", reason: "ISSUED_AFTER_UPLOAD", label: null, found: null, expected: null },
    } as const;
    expect(() => runInputs(request, { ...base, text, textSource: refused })).toThrow(
      expect.objectContaining({ body: expect.objectContaining({ code: "TEXT_NOT_READ" }) }),
    );
  });

  it("does not block a trusted photo reading: its inputs are those of the same text without a photo source", () => {
    const text =
      "Runway AI receipt\nDate paid: Nov 14, 2026\nSubtotal $50.00\nQST (9.975%) $4.99\nGST (5%) $2.50\nTotal $57.49 USD";
    const trusted = {
      ...photo,
      reading: { verdict: "trusted", reason: null, label: null, found: null, expected: null },
    } as const;
    expect(runInputs(request, { ...base, text, textSource: trusted }, new Date("2026-11-20T12:00:00Z"))).toEqual(
      runInputs(request, { ...base, text }, new Date("2026-11-20T12:00:00Z")),
    );
  });

  it("runs the rules on a photo whose amounts add up", () => {
    const text =
      "Runway AI receipt\nDate paid: Nov 14, 2026\nSubtotal $50.00\nQST (9.975%) $4.99\nGST (5%) $2.50\nTotal $57.49 USD";
    expect(runInputs(request, { ...base, text, textSource: photo })).toMatchObject({ document: text });
  });
});

describe("what Verikora sends to Sovkora", () => {
  it("sends the named ruleset only when one was asked for, and never for another jurisdiction", () => {
    const doc = { mimeType: "application/pdf", text: LEASE, content: pdf(10) };
    const day = new Date("2026-10-19T12:00:00Z");
    expect(
      runInputs({ studio: "compliance-check", jurisdiction: "QC", ruleset: "qc-invoice" }, doc, day),
    ).toMatchObject({ jurisdiction: "QC", ruleset: "qc-invoice", asOf: "2026-10-19" });
    expect(runInputs({ studio: "compliance-check", jurisdiction: "QC" }, doc, day)).not.toHaveProperty("ruleset");
  });
  it("never sends the dated lease reference to the Studio (its schema does not take it) but keeps it as its own record", () => {
    const doc = { mimeType: "application/pdf", text: LEASE, content: pdf(10) };
    const request = {
      studio: "compliance-check",
      jurisdiction: "QC",
      ruleset: "qc-residential-lease/2026-10-24",
      asOf: "2026-10-29",
    } as const;
    const inputs = runInputs(request, doc);
    expect(inputs).not.toHaveProperty("ruleset");
    expect(keptInputs(request, inputs)).toEqual({
      jurisdiction: "QC",
      asOf: "2026-10-29",
      ruleset: "qc-residential-lease/2026-10-24",
    });
  });
  it("declares a visit notice or an état des lieux by its kind, and names only the invoice and the service contract as rulesets", () => {
    const doc = { mimeType: "application/pdf", text: LEASE, content: pdf(10) };
    expect(
      runInputs(
        { studio: "compliance-check", jurisdiction: "QC", ruleset: "qc-visit-notice", asOf: "2026-10-29" },
        doc,
      ),
    ).toMatchObject({ declaredKind: "NOTICE" });
    expect(
      runInputs(
        { studio: "compliance-check", jurisdiction: "QC", ruleset: "qc-premises-condition", asOf: "2026-10-29" },
        doc,
      ),
    ).toMatchObject({ declaredKind: "CONDITION_REPORT" });
    expect(
      runInputs(
        { studio: "compliance-check", jurisdiction: "QC", ruleset: "qc-service-contract", asOf: "2026-10-29" },
        doc,
      ),
    ).toMatchObject({ ruleset: "qc-service-contract" });
  });
  it("sends the text, the jurisdiction and today's date to the compliance Studio", () => {
    const inputs = runInputs(
      { studio: "compliance-check", jurisdiction: "FR" },
      { mimeType: "application/pdf", text: LEASE, content: pdf(10) },
      new Date("2026-10-14T12:00:00Z"),
    );
    expect(inputs).toEqual({ document: LEASE, jurisdiction: "FR", asOf: "2026-10-14" });
  });
  it("dates the check on the Québec day: 01:30 UTC on the 24th is still the 23rd in Montréal", () => {
    const doc = { mimeType: "application/pdf", text: LEASE, content: pdf(10) };
    expect(
      runInputs({ studio: "compliance-check", jurisdiction: "QC" }, doc, new Date("2026-10-24T01:30:00Z")),
    ).toMatchObject({ asOf: "2026-10-23" });
    expect(
      runInputs({ studio: "compliance-check", jurisdiction: "QC" }, doc, new Date("2026-10-24T12:00:00Z")),
    ).toMatchObject({ asOf: "2026-10-24" });
  });
  it("sends the PDF itself, in base64, to the authenticity Studio — and the expected issuer when given", () => {
    const content = pdf(4);
    expect(
      runInputs(
        { studio: "document-authenticity", expectedIssuer: "Agence Dupont" },
        { mimeType: "application/pdf", text: "", content },
      ),
    ).toEqual({ documentBase64: content.toString("base64"), expectedIssuer: "Agence Dupont" });
  });
  it("refuses what a Studio cannot read, before calling Sovkora", () => {
    expect(() =>
      runInputs(
        { studio: "compliance-check", jurisdiction: "FR" },
        { mimeType: "application/pdf", text: "  ", content: pdf(1) },
      ),
    ).toThrow(/no text layer/);
    expect(() =>
      runInputs(
        { studio: "compliance-check", jurisdiction: "FR" },
        { mimeType: "text/plain", text: "a".repeat(60_001), content: Buffer.from("a") },
      ),
    ).toThrow(/longer/);
    expect(() =>
      runInputs({ studio: "document-authenticity" }, { mimeType: "text/plain", text: "x", content: Buffer.from("x") }),
    ).toThrow(/PDF and Word files/);
    // A Word file is examined as a file too (verikora#229, document-authenticity 1.3.0).
    const word = Buffer.from("PK\u0003\u0004 word");
    expect(runInputs({ studio: "document-authenticity" }, { mimeType: DOCX_MIME, text: "", content: word })).toEqual({
      documentBase64: word.toString("base64"),
    });
    expect(() =>
      runInputs(
        { studio: "document-authenticity" },
        { mimeType: "application/pdf", text: "", content: pdf(5_000_001) },
      ),
    ).toThrow(/5 MB/);
  });
});

describe("reports", () => {
  const compliance = {
    rulesetId: "fr-residential-lease",
    rulesetVersion: "2026-07-01",
    jurisdiction: "FR",
    asOf: "2026-10-14",
    findings: [
      {
        ruleId: "FR-LEASE-005",
        title: "Dépôt plafonné",
        severity: "BLOCKING",
        verdict: "FAIL",
        evidenceSpan: { quote: "Dépôt de garantie : 2 550 €" },
        explanation: "Excède un mois.",
        citation: "Loi 89-462, art. 22",
      },
    ],
  };
  it("asks for attention on a failed rule or an incoherent signal — never on its own judgement", () => {
    expect(needsAttention(compliance)).toBe(true);
    expect(needsAttention({ ...compliance, findings: [{ ...compliance.findings[0]!, verdict: "PASS" }] })).toBe(false);
    expect(needsAttention({ signals: [{ signalId: "PDF-META-002", level: "incohérent", observation: "…" }] })).toBe(
      true,
    );
    expect(needsAttention({ signals: [{ signalId: "PDF-META-001", level: "observé", observation: "…" }] })).toBe(false);
    expect(needsAttention(null)).toBe(false);
  });
  // krizaka-internal#3982: the page said « À regarder · 4 règles » under a « Vérifié » header, because only a blocking failure counted.
  it("asks for attention on any failed rule, whatever its severity — the header never says « Vérifié » over open findings", () => {
    const failed = (severity: "MAJOR" | "ADVISORY") => ({
      ...compliance,
      findings: [{ ...compliance.findings[0]!, severity }],
    });
    expect(needsAttention(failed("MAJOR"))).toBe(true);
    expect(needsAttention(failed("ADVISORY"))).toBe(true);
  });
  it("makes the findings searchable: rule, explanation, passage, citation", () => {
    const text = searchText(compliance);
    for (const word of ["FR-LEASE-005", "Excède un mois.", "Dépôt de garantie : 2 550 €", "art. 22"])
      expect(text).toContain(word);
  });
  it("derives a document's state from its latest analyses", () => {
    expect(documentStatus([])).toBe("stored");
    expect(
      documentStatus([
        { status: "running", attention: false },
        { status: "succeeded", attention: true },
      ]),
    ).toBe("analysing");
    expect(documentStatus([{ status: "succeeded", attention: true }])).toBe("attention");
    expect(
      documentStatus([
        { status: "succeeded", attention: false },
        { status: "failed", attention: false },
      ]),
    ).toBe("checked");
    expect(documentStatus([{ status: "failed", attention: false }])).toBe("failed");
  });
  // krizaka-internal#4134: the body said « À corriger · 1 Bloquant » under an « À regarder » header, library row and home row.
  it("reads « À corriger » when a latest report holds a failed blocking rule, before any point to look at", () => {
    expect(documentStatus([{ status: "succeeded", attention: true, blocking: true }])).toBe("blocking");
    expect(
      documentStatus([
        { status: "succeeded", attention: true, blocking: false },
        { status: "succeeded", attention: true, blocking: true },
      ]),
    ).toBe("blocking");
    expect(documentStatus([{ status: "succeeded", attention: true, blocking: false }])).toBe("attention");
    expect(documentStatus([{ status: "running", attention: true, blocking: true }])).toBe("analysing");
    // a failed run's stale report never makes it blocking
    expect(documentStatus([{ status: "failed", attention: false, blocking: true }])).toBe("failed");
  });
});

describe("uploads", () => {
  it("takes a PDF by its first bytes, a text file by its name, and nothing else", async () => {
    const pdfBytes = await cleanPdf();
    expect(await checkUpload({ name: "bail.pdf", type: "application/octet-stream", size: 20 }, pdfBytes)).toMatchObject(
      { mimeType: "application/pdf", pages: 1 },
    );
    expect(await checkUpload({ name: "notes.txt", type: "", size: 3 }, Buffer.from("abc"))).toMatchObject({
      mimeType: "text/plain",
    });
    await expect(
      checkUpload({ name: "x.pdf", type: "application/pdf", size: 3 }, Buffer.from("MZ\u0090")),
    ).rejects.toMatchObject({ body: { code: "FILE_EXECUTABLE", reason: "EXECUTABLE" } });
    await expect(
      checkUpload({ name: "x.txt", type: "text/plain", size: 2 }, Buffer.from([0x41, 0x00])),
    ).rejects.toMatchObject({ status: 415 });
    await expect(
      checkUpload({ name: "x.pdf", type: "application/pdf", size: 0 }, Buffer.alloc(0)),
    ).rejects.toMatchObject({ body: { code: "EMPTY_FILE" } });
    await expect(
      checkUpload({ name: "x.pdf", type: "application/pdf", size: 1 }, new Uint8Array(10 * 1024 * 1024 + 1)),
    ).rejects.toMatchObject({ status: 413 });
  });
  it("names a document after its file, safely", () => {
    expect(titleOf("bail_2026-appartement.pdf")).toBe("bail 2026 appartement");
    expect(safeFilename("../../etc/passwd")).toBe(".._.._etc_passwd");
    expect(safeFilename("Facture n°12 (copie).pdf")).toBe("Facture n_12 _copie_.pdf");
  });
  it("keeps a PDF's lines, drops its layout spaces", () => {
    expect(normaliseText("Loyer   mensuel :\t850 €\r\n\n\n\nFin ")).toBe("Loyer mensuel : 850 €\n\nFin");
  });
});

describe("search", () => {
  it("escapes everything but the markers around a match", () => {
    expect(passageHtml("le \u0002dépôt\u0003 <script>alert(1)</script> & co")).toBe(
      "le <b>dépôt</b> &lt;script&gt;alert(1)&lt;/script&gt; &amp; co",
    );
  });
  it("cleans the query", () => {
    expect(normaliseQuery("  dépôt\u0000 garantie ")).toBe("dépôt  garantie");
    expect(normaliseQuery("x".repeat(500))).toHaveLength(200);
  });
});

describe("the key of a start", () => {
  const DOC = DOCUMENT_ID;
  const request = { studio: "compliance-check", jurisdiction: "QC", asOf: "2026-11-13" } as const;

  /** Sovkora's edge as `IdempotentRunStartService` answers: one run per key; the answers to the first `lost` starts never arrive. */
  function edge(lost: number) {
    const keys: string[] = [];
    const fetch = async (_url: string, init: RequestInit = {}) => {
      if (init.method !== "POST") {
        return Response.json([{ studioKey: "compliance-check" }]);
      }
      keys.push(new Headers(init.headers).get("idempotency-key") ?? "");
      if (keys.length <= lost) {
        throw new Error("the answer was lost");
      }
      return Response.json({ id: RUN_ID, studioKey: "compliance-check", status: "RUNNING" }, { status: 202 });
    };
    const options = { baseUrl: "https://x/edge", apiKey: "oz_t", fetch: fetch as typeof globalThis.fetch };
    return { keys, engine: createAnalysisEngine(options) };
  }

  it("a retried start reuses its key and a new run gets a new one", async () => {
    holdLease(LEASE);
    const { keys, engine } = edge(1);
    useSovkoraClient(engine);
    await expect(startAnalysis("owner", DOC, request)).rejects.toMatchObject({ body: { code: "SOVKORA_UNAVAILABLE" } });
    expect(held.rows).toEqual([]);
    await startAnalysis("owner", DOC, request);
    expect(held.rows.map((r) => r.run_id)).toEqual([RUN_ID]);
    held.rows[0]!.status = "failed";
    await startAnalysis("owner", DOC, request);
    const [first, retried, next] = keys;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(retried).toBe(first);
    expect(next).not.toBe(first);
  });

  it("two clicks at once send one key, so Sovkora starts one run", async () => {
    holdLease(LEASE);
    const { keys, engine } = edge(0);
    useSovkoraClient(engine);
    await Promise.all([startAnalysis("owner", DOC, request), startAnalysis("owner", DOC, request)]);
    expect(keys).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), keys[0]]);
  });

  it("another document, Studio or input never shares a key", () => {
    const inputs = { document: "Bail", jurisdiction: "QC" };
    const first = startKey(DOC, "compliance-check", 0, inputs);
    expect(startKey(RUN_ID, "compliance-check", 0, inputs)).not.toBe(first);
    expect(startKey(DOC, "document-authenticity", 0, inputs)).not.toBe(first);
    expect(startKey(DOC, "compliance-check", 0, { ...inputs, document: "Bail 2" })).not.toBe(first);
  });

  it("the same inputs in any order give one key, even when a name or a value holds a comma", () => {
    // ["a,b", "c"] and ["a", "b,c"] read the same as text: only the names order them.
    expect(startKey(DOC, "compliance-check", 0, { "a,b": "c", a: "b,c" })).toBe(
      startKey(DOC, "compliance-check", 0, { a: "b,c", "a,b": "c" }),
    );
  });
});
