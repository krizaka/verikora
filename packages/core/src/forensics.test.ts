import { describe, expect, it } from "vitest";

import { analysePdf, countRevisions, fraudReport, NotAPdfError } from "./forensics";

/**
 * Synthetic fixtures built byte by byte (persona cast data, no real document). The clean stub is what a payroll system prints;
 * the edited one is the same file re-saved by a consumer editor, which appends an incremental update with its own Info.
 */
const bytesOf = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
const objects = (producer: string, id = 4) =>
  `${id} 0 obj\n<< /Producer (${producer}) /Creator (${producer}) >>\nendobj\n`;
const base = (producer: string) =>
  `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n${objects(producer)}xref\n0 5\ntrailer\n<< /Size 5 /Root 1 0 R /Info 4 0 R >>\nstartxref\n300\n%%EOF\n`;
const cleanStub = (producer = "ADP Payroll Services") => bytesOf(base(producer));
const edited = (producer: string, by: string) =>
  bytesOf(
    `${base(producer)}${objects(by, 5)}xref\n5 1\ntrailer\n<< /Size 6 /Root 1 0 R /Info 5 0 R /Prev 300 >>\nstartxref\n700\n%%EOF\n`,
  );

describe("analysePdf", () => {
  it("finds nothing on a clean payroll stub, and never gives a score", () => {
    const report = analysePdf(cleanStub(), { documentKind: "payroll" });
    expect(report).not.toHaveProperty("tamperScore");
    expect(report.anomalies).toEqual([]);
    expect(report.revisions).toBe(1);
    expect(fraudReport.parse(report)).toEqual(report);
  });

  it("reports the same stub edited in a consumer editor as three unusual signals, none inconsistent", () => {
    const report = analysePdf(edited("ADP Payroll Services", "iLovePDF"), { documentKind: "payroll" });
    expect(report.anomalies.map((a) => a.level)).toEqual(["unusual", "unusual", "unusual"]);
    expect(report.anomalies.map((a) => a.kind).sort()).toEqual([
      "incremental-update",
      "producer-changed",
      "producer-mismatch",
    ]);
    expect(report.revisions).toBe(2);
    expect(report.producer).toBe("iLovePDF");
    expect(fraudReport.parse(report)).toEqual(report);
  });

  it("flags producer-mismatch for a consumer editor on a payroll document", () => {
    const report = analysePdf(cleanStub("Canva"), { documentKind: "payroll" });
    expect(report.anomalies).toHaveLength(1);
    expect(report.anomalies[0]).toMatchObject({ kind: "producer-mismatch", page: null, bbox: null });
    expect(report.anomalies[0]?.evidence).toContain("Canva");
  });

  it("does not judge a producer against a document that has no expected origin", () => {
    expect(analysePdf(cleanStub("Canva")).anomalies).toEqual([]);
    expect(analysePdf(cleanStub("Canva"), { documentKind: "other" }).anomalies).toEqual([]);
  });

  it("reads a hex-encoded UTF-16 producer", () => {
    const hex = Array.from("\uFEFFSejda", (c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
    const bytes = bytesOf(base("x").replace("(x) /Creator (x)", `<${hex}> /Creator (x)`));
    expect(analysePdf(bytes, { documentKind: "payroll" }).producer).toBe("Sejda");
  });

  it("reads a signed file's update as observed, an unsigned one as unusual", () => {
    const unsigned = analysePdf(edited("ADP", "ADP"));
    const signed = analysePdf(
      bytesOf(
        new TextDecoder("latin1")
          .decode(edited("ADP", "ADP"))
          .replace("/Type /Page ", "/ByteRange [0 10 20 30] /Type /Page "),
      ),
    );
    expect(unsigned.anomalies[0]?.level).toBe("unusual");
    expect(signed.anomalies[0]?.level).toBe("observed");
    expect(signed.anomalies[0]?.evidence).toContain("signature");
  });

  it("does not count the second %%EOF of a linearized file as a change", () => {
    const text = base("ADP").replace("1 0 obj", "1 0 obj\n<< /Linearized 1 >>\nendobj\n9 0 obj") + "%%EOF\n";
    expect(countRevisions(text)).toBe(1);
    expect(analysePdf(bytesOf(text)).anomalies).toEqual([]);
  });

  it("refuses what is not a PDF", () => {
    expect(() => analysePdf(bytesOf("hello"))).toThrow(NotAPdfError);
  });
});

/** A one-page stub with a content stream drawing a pay figure and a date, and an Info dictionary: fictional cast data. */
const content = (draws: string) => `BT /F1 10 Tf 300 700 Td (${draws}) Tj ET`;
const stream = (body: string, id: number) =>
  `${id} 0 obj\n<< /Length ${body.length} >>\nstream\n${body}\nendstream\nendobj\n`;
const page = `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R >>\nendobj\n`;
const pdfText = (info: string, draws = "2400.00") =>
  `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n${page}4 0 obj\n${info}\nendobj\n${stream(content(draws), 5)}xref\n0 6\ntrailer\n<< /Size 6 /Root 1 0 R /Info 4 0 R >>\nstartxref\n300\n%%EOF\n`;
const info = (creator: string, producer: string) => `<< /Creator (${creator}) /Producer (${producer}) >>`;
const laterSave = (original: string, body: string) =>
  bytesOf(`${original}${body}xref\n0 1\ntrailer\n<< /Size 6 /Root 1 0 R /Prev 300 >>\nstartxref\n900\n%%EOF\n`);

describe("PDF-REV-002: what a later save changed", () => {
  const original = pdfText(info("ADP", "ADP"));

  it("reports a replaced content stream that draws an amount, with its page and box, and no document value", () => {
    const report = analysePdf(laterSave(original, stream(content("9400.00"), 5)));
    const rev = report.signals.filter((s) => s.signalId === "PDF-REV-002");
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({
      level: "inhabituel",
      family: "history",
      evidence: { page: 1, revision: 2, objectRef: "5 0 R", field: "amount", box: [300, 700, 335, 710] },
    });
    expect(JSON.stringify(rev)).not.toMatch(/9400|2400/);
  });

  it("reports a date drawn by the replaced object as a date", () => {
    const report = analysePdf(laterSave(original, stream(content("2026-10-31"), 5)));
    expect(report.signals.find((s) => s.signalId === "PDF-REV-002")?.evidence).toMatchObject({ field: "date" });
  });

  it("reports a replaced page object, without a field when it draws no figure", () => {
    const report = analysePdf(laterSave(original, page));
    const rev = report.signals.find((s) => s.signalId === "PDF-REV-002");
    expect(rev?.evidence).toMatchObject({ page: 1, revision: 2, objectRef: "3 0 R" });
    expect(rev?.evidence?.field).toBeUndefined();
  });

  it("reads a later save that signs the file as observed", () => {
    const signed = laterSave(
      original.replace("/Type /Page ", "/ByteRange [0 10 20 30] /Type /Page "),
      stream(content("9400.00"), 5),
    );
    expect(analysePdf(signed).signals.find((s) => s.signalId === "PDF-REV-002")?.level).toBe("observé");
  });

  it("gives nothing for a later save that only rewrites the information dictionary, nor for the clean file", () => {
    expect(analysePdf(bytesOf(original)).signals).toEqual([]);
    const metaOnly = laterSave(original, `4 0 obj\n${info("ADP", "ADP")}\nendobj\n`);
    expect(analysePdf(metaOnly).signals.filter((s) => s.signalId === "PDF-REV-002")).toEqual([]);
  });
});

describe("PDF-META-005: creator and producer of different classes", () => {
  it("reports a payroll generator as creator with an editor as producer, an object reference and no value", () => {
    const report = analysePdf(bytesOf(pdfText(info("ADP Payroll Services", "iLovePDF"))));
    const meta = report.signals.filter((s) => s.signalId === "PDF-META-005");
    expect(meta).toHaveLength(1);
    expect(meta[0]).toMatchObject({ level: "inhabituel", family: "history", evidence: { objectRef: "4 0 R" } });
    expect(JSON.stringify(meta)).not.toMatch(/iLovePDF|ADP/);
  });

  it("gives nothing when creator and producer are of one class, or of an unknown class", () => {
    expect(analysePdf(bytesOf(pdfText(info("ADP", "Ceridian")))).signals).toEqual([]);
    expect(analysePdf(bytesOf(pdfText(info("Writer", "LibreOffice")))).signals).toEqual([]);
  });

  it("reads the XMP history: agreeing leaves it unusual, a contradiction with the information dictionary is inconsistent", () => {
    const xmp = (producer: string) => `<x:xmpmeta><pdf:Producer>${producer}</pdf:Producer></x:xmpmeta>`;
    const agree = analysePdf(bytesOf(`${pdfText(info("ADP", "Sejda"))}${xmp("Sejda")}`));
    const differ = analysePdf(bytesOf(`${pdfText(info("ADP", "Sejda"))}${xmp("ADP Payroll")}`));
    expect(agree.signals.find((s) => s.signalId === "PDF-META-005")?.level).toBe("inhabituel");
    expect(differ.signals.find((s) => s.signalId === "PDF-META-005")?.level).toBe("incohérent");
  });
});
