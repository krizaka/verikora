import { beforeAll, describe, expect, it } from "vitest";

import { startAnalysis } from "../analyses";
import { migrate, query } from "../db";
import { getDocument, listDocuments, rememberDeclaredKind, storeDocument } from "../documents";
import { ReadingRefused } from "../reading-refused";
import { textPdf } from "../test-pdf";

/** The text is read after the upload answered (verikora#21). Against a real PostgreSQL (skipped without DATABASE_IT=1 and DATABASE_URL). */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const LEASE = [
  "BAIL DE LOGEMENT",
  "Loyer mensuel : 1 450 $, payable le premier jour du mois.",
  "Duree : 12 mois, du 1er juillet 2026 au 30 juin 2027.",
];
const file = { name: "bail.pdf", type: "application/pdf", size: 100 };
const COMPLIANCE = { studio: "compliance-check", jurisdiction: "QC" } as const;

describe.runIf(enabled)("a deferred upload (202 Accepted)", () => {
  beforeAll(async () => {
    await migrate();
  });
  const account = async () =>
    (
      await query<{ id: string }>(
        "INSERT INTO accounts (email, password_hash, email_verified_at) VALUES ($1, 'x', now()) RETURNING id",
        [`x-${Math.random().toString(36).slice(2)}@example.test`],
      )
    )[0]!.id;

  it("saves the row queued with no text, and the worker's reading completes it: text, pages, kind, title", async () => {
    const owner = await account();
    const { summary, finish } = await storeDocument(owner, file, textPdf(LEASE), "auto", undefined, undefined, {
      defer: true,
    });
    expect(summary).toMatchObject({ extraction: "queued", hasText: false, pages: 1 });
    expect(finish).toBeTypeOf("function");
    await finish!();
    const doc = await getDocument(owner, summary.id);
    expect(doc).toMatchObject({ extraction: "done", hasText: true, pages: 1, extractionError: null });
    expect(doc.text).toContain("Loyer mensuel");
    expect((await listDocuments(owner))[0]!.extraction).toBe("done");
  });

  it("a type a person named, before or during the reading, is never read over, and a sent type names a file already there", async () => {
    const owner = await account();
    const later = { defer: true } as const;
    const send = (words: string[], type: "auto" | "invoice" | "contract") =>
      storeDocument(owner, file, textPdf(words), type, undefined, undefined, later);

    const read = await send([...LEASE, "a"], "auto");
    await read.finish!();
    expect(await getDocument(owner, read.summary.id)).toMatchObject({ kind: "lease", kindNamed: false });

    const before = await send([...LEASE, "b"], "invoice");
    await before.finish!();
    expect(await getDocument(owner, before.summary.id)).toMatchObject({ kind: "invoice", kindNamed: true });

    const during = await send([...LEASE, "c"], "auto");
    await rememberDeclaredKind(owner, during.summary.id, "contract", true);
    await during.finish!();
    expect(await getDocument(owner, during.summary.id)).toMatchObject({ kind: "contract", kindNamed: true });

    const again = await send([...LEASE, "a"], "contract");
    expect(again).toMatchObject({ duplicate: true, summary: { kind: "contract", kindNamed: true } });
    expect(await getDocument(owner, read.summary.id)).toMatchObject({ kind: "contract", kindNamed: true });
  });

  it("a trusted lease photo with a short « Taxes » line and no amount is not refused TEXT_NOT_READ: the gate reads the row's kind", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, textPdf([...LEASE, "z"]), "lease", undefined, undefined, {
      defer: true,
    });
    const text = [...LEASE, "Taxes", "Signature du locateur et du locataire"].join("\n");
    const source = { kind: "ocr", engine: "tesseract", confidence: 90, photos: 1, lowConfidence: false, origin: null };
    await query("UPDATE documents SET extraction = 'done', text = $2, text_source = $3 WHERE id = $1", [
      summary.id,
      text,
      JSON.stringify({
        ...source,
        reading: { verdict: "trusted", reason: null, label: null, found: null, expected: null },
      }),
    ]);
    // Whatever stops the run after the gate (no engine in this test), it is not the reading gate.
    const outcome = await startAnalysis(owner, summary.id, COMPLIANCE).then(
      () => null,
      (error: { body?: { code?: string } }) => error.body?.code ?? null,
    );
    expect(outcome).not.toBe("TEXT_NOT_READ");
  });

  it("a check waits for the text: 409 EXTRACTING while it is read", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, textPdf([...LEASE, "x"]), "lease", undefined, undefined, {
      defer: true,
    });
    await expect(startAnalysis(owner, summary.id, COMPLIANCE)).rejects.toMatchObject({
      status: 409,
      body: { code: "EXTRACTING" },
    });
  });

  it("keeps the reason on the row when the reading fails, and a second upload of the same file reads it again", async () => {
    const owner = await account();
    const bytes = textPdf([...LEASE, "y"]);
    const first = await storeDocument(owner, file, bytes, "lease", undefined, undefined, { defer: true });
    await query("UPDATE documents SET extraction = 'failed', extraction_error = 'FILE_TOO_COMPLEX' WHERE id = $1", [
      first.summary.id,
    ]);
    expect(await getDocument(owner, first.summary.id)).toMatchObject({
      extraction: "failed",
      extractionError: "FILE_TOO_COMPLEX",
    });
    await expect(startAnalysis(owner, first.summary.id, COMPLIANCE)).rejects.toMatchObject({
      status: 422,
      body: { code: "FILE_TOO_COMPLEX" },
    });
    const again = await storeDocument(owner, file, bytes, "lease", undefined, undefined, { defer: true });
    expect(again.summary.id).toBe(first.summary.id);
    expect(again.duplicate).toBe(false);
    await again.finish!();
    expect((await getDocument(owner, first.summary.id)).extraction).toBe("done");
  });

  it("keeps a refused reading on the row as « not read » with its decision, and lists it in the review list with the failed check", async () => {
    const owner = await account();
    const source = {
      kind: "ocr" as const,
      engine: "tesseract",
      confidence: 78,
      photos: 1,
      lowConfidence: false,
      origin: null,
      reading: {
        verdict: "refused" as const,
        reason: "AMOUNTS_MISSING",
        label: "subtotal" as const,
        found: null,
        expected: null,
      },
    };
    const { summary, finish } = await storeDocument(
      owner,
      file,
      textPdf([...LEASE, "refused"]),
      "lease",
      undefined,
      async () => {
        throw new ReadingRefused(source);
      },
      { defer: true },
    );
    await finish!();
    expect(await getDocument(owner, summary.id)).toMatchObject({
      extraction: "failed",
      extractionError: "PHOTO_NOT_READ",
      text: "",
      textSource: { reading: { verdict: "refused", reason: "AMOUNTS_MISSING", label: "subtotal" } },
    });
    const listed = (await listDocuments(owner)).find((d) => d.id === summary.id);
    expect(listed?.readingRefused).toMatchObject({ reason: "AMOUNTS_MISSING", label: "subtotal" });
    await expect(startAnalysis(owner, summary.id, COMPLIANCE)).rejects.toMatchObject({
      status: 422,
      body: { code: "PHOTO_NOT_READ" },
    });
  });

  it("shows a reading that never ended (the process restarted) as failed, never as an endless wait", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, textPdf([...LEASE, "z"]), "lease", undefined, undefined, {
      defer: true,
    });
    await query("UPDATE documents SET extraction_at = now() - interval '10 minutes' WHERE id = $1", [summary.id]);
    expect((await getDocument(owner, summary.id)).extraction).toBe("failed");
  });
});
