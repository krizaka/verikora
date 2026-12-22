import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

import { runInputs } from "./analyses";
import { createImageCleaner, VERIKORA_IMAGE_RULES } from "./images";
import { INVOICE_LINES, pageSvg, screenshotOfInvoice } from "./images/fixtures";
import type { OcrEngine, OcrResult } from "./ocr";
import { tesseractEngine, VERIKORA_OCR_RULES } from "./ocr";

type Kept = { text: string; source: unknown };
const captured = vi.hoisted(() => ({ textOf: null as unknown }));
vi.mock("./documents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./documents")>();
  return {
    ...actual,
    storeDocument: async (_o: string, _f: unknown, _b: unknown, _r: unknown, _p: unknown, textOf: unknown) => {
      captured.textOf = textOf;
      return { summary: { id: "doc-1" }, duplicate: false };
    },
  };
});

import { type PhotoDeps, storePhotos } from "./photos";
import { ReadingRefused } from "./reading-refused";

/**
 * The capture route's corpus cases (VER-019, S2) on STAND-INS: the corpus files themselves are not in the repository, so the
 * photos here are fictional images made by the fixtures (lib/images/fixtures.ts), and the engine is the REAL Tesseract run on
 * them (nothing hand-typed). The stand-in of « the photo of a screen » is a page whose amount column is empty (the failure
 * measured on the corpus photo: labels read, amounts lost, confidence above the floor); its blurred copy is the same image blurred.
 */
const SCREEN_LINES = [
  "Runway AI receipt",
  "Date paid: Nov 14, 2026",
  "Subtotal",
  "QST (9.975%)",
  "GST (5%)",
  "Total USD",
];
const screenPhoto = async () =>
  new Uint8Array(
    await sharp(pageSvg(SCREEN_LINES, 1200, 700))
      .jpeg({ quality: 90 })
      .toBuffer(),
  );
const blurredCopy = async () =>
  new Uint8Array(
    await sharp(await screenPhoto())
      .blur(8)
      .jpeg()
      .toBuffer(),
  );

const real = tesseractEngine();
/** The reading the real engine returned for `screenPhoto()` (recorded once, fictional page): every label read, every amount lost, confidence 95. */
const RECORDED_SCREEN_READING: OcrResult = {
  text: "Runway Al receipt\n\nDate paid: Nov 14, 2026\nSubtotal\n\nQST (9.975%)\n\nGST (5%)\n\nTotal USD",
  confidence: 95,
  pages: [],
};
const replay = (result: OcrResult): OcrEngine => ({ name: "tesseract", read: async () => result });
const deps = (ocr: OcrEngine): PhotoDeps => ({
  cleaner: createImageCleaner(VERIKORA_IMAGE_RULES),
  ocr,
  vision: null,
  ocrRules: VERIKORA_OCR_RULES,
  imageRules: VERIKORA_IMAGE_RULES,
});
const keptOf = (): Promise<Kept> => (captured.textOf as () => Promise<Kept>)();
const request = { studio: "compliance-check", jurisdiction: "QC" } as const;
const pdf = { mimeType: "application/pdf", content: Buffer.from("%PDF-1.7\n") };

describe("the capture of the photo of a screen (stand-in), on the recorded reading", () => {
  it("refuses AMOUNTS_MISSING although the recorded confidence is above the floor", async () => {
    expect(RECORDED_SCREEN_READING.confidence).toBeGreaterThanOrEqual(VERIKORA_OCR_RULES.minConfidence);
    await storePhotos("owner", [{ name: "screen.jpg", type: "image/jpeg", bytes: await screenPhoto() }], "auto", {
      deps: deps(replay(RECORDED_SCREEN_READING)),
    });
    const error = (await keptOf().then(
      () => null,
      (e: unknown) => e,
    )) as ReadingRefused;
    expect(error).toBeInstanceOf(ReadingRefused);
    expect(error.source).toMatchObject({ kind: "ocr", lowConfidence: false });
    expect((error.source as { confidence: number }).confidence).toBeGreaterThanOrEqual(
      VERIKORA_OCR_RULES.minConfidence,
    );
    expect(error.body).toMatchObject({
      code: "PHOTO_NOT_READ",
      reading: { verdict: "refused", reason: "AMOUNTS_MISSING" },
    });
  }, 90_000);
});

describe("the capture of the photo of a screen (stand-in), read by the real engine", () => {
  it("answers PHOTO_NOT_READ although the engine's confidence is above the floor, and no text is kept to analyse", async () => {
    const seen: number[] = [];
    const spy: OcrEngine = {
      name: "tesseract",
      read: async (images, languages) => {
        const result = await real.read(images, languages);
        seen.push(result.confidence);
        return result;
      },
    };
    await storePhotos("owner", [{ name: "screen.jpg", type: "image/jpeg", bytes: await screenPhoto() }], "auto", {
      deps: deps(spy),
    });
    const error = await keptOf().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ReadingRefused);
    expect(seen[0]).toBeGreaterThanOrEqual(VERIKORA_OCR_RULES.minConfidence);
    expect(error).toMatchObject({
      status: 422,
      body: { code: "PHOTO_NOT_READ", reading: { verdict: "refused", reason: "AMOUNTS_MISSING" } },
    });
    // No report can start from it: the source that travels with the refusal stops the rules before any Studio call.
    const { source } = error as ReadingRefused;
    expect(() => runInputs(request, { ...pdf, text: "Subtotal\nTotal USD", textSource: source })).toThrow(
      expect.objectContaining({ body: expect.objectContaining({ code: "TEXT_NOT_READ" }) }),
    );
  }, 90_000);

  it("the blurred copy of the same image is refused with PHOTO_BLURRY before anything is read or stored", async () => {
    const read = vi.fn(real.read.bind(real));
    captured.textOf = null;
    await expect(
      storePhotos("owner", [{ name: "blur.jpg", type: "image/jpeg", bytes: await blurredCopy() }], "auto", {
        deps: deps({ name: "tesseract", read }),
      }),
    ).rejects.toMatchObject({ status: 422, body: { code: "PHOTO_BLURRY", photo: 1 } });
    expect(read).not.toHaveBeenCalled();
    expect(captured.textOf).toBeNull();
  }, 90_000);
});

/**
 * The one normalisation the screenshot's reading is allowed against the PDF's text: the layout only (spaces and tabs within a
 * line collapsed to one, each line trimmed, blank lines dropped). No character is changed, so every word and figure must match.
 */
const layoutOnly = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");

describe("the capture of the screenshot of an invoice, read by the real engine", () => {
  it("is trusted, and gives the rules the same document text as the PDF it shows (layout aside), with a photo as its source (the header's « Lu sur une photo »)", async () => {
    await storePhotos("owner", [{ name: "shot.png", type: "image/png", bytes: await screenshotOfInvoice() }], "auto", {
      deps: deps(real),
    });
    const kept = await keptOf();
    expect(kept.source).toMatchObject({ kind: "ocr", reading: { verdict: "trusted" } });
    const asOf = "2026-03-20";
    const fromPhoto = runInputs({ ...request, asOf }, { ...pdf, text: kept.text, textSource: kept.source as never });
    const fromPdf = runInputs({ ...request, asOf }, { ...pdf, text: INVOICE_LINES.join("\n") });
    // The Studio writes its report from these inputs alone: the same text (layout aside) and the same other inputs, the same report.
    expect(layoutOnly(fromPhoto.document!)).toBe(layoutOnly(fromPdf.document!));
    expect({ ...fromPhoto, document: layoutOnly(fromPhoto.document!) }).toEqual({
      ...fromPdf,
      document: layoutOnly(fromPdf.document!),
    });
  }, 90_000);
});
