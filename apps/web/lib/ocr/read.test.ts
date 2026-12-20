import { describe, expect, it, vi } from "vitest";

import type { OcrEngine, VisionReader } from "./port";
import { readPhotoText } from "./read";
import { VERIKORA_OCR_RULES } from "./rules";

const long = "Le locateur loue au locataire le logement situé au 123 rue Exemple, loyer mensuel 1 150,00 $.";
const engine = (text: string, confidence: number): OcrEngine => ({
  name: "tesseract",
  read: vi.fn(async () => ({ text, confidence, pages: [{ text, confidence }] })),
});
const vision = (answer: Awaited<ReturnType<VisionReader["read"]>>): VisionReader => ({
  read: vi.fn(async () => answer),
});
const images = [new Uint8Array([1])];

describe("reading the text of photos", () => {
  it("trusts the local engine when it is confident, and never calls the model", async () => {
    const v = vision({ text: "x", runId: "r", model: null });
    const r = await readPhotoText(images, { ocr: engine(long, 91.4), vision: v, rules: VERIKORA_OCR_RULES });
    expect(r.source).toEqual({
      kind: "ocr",
      engine: "tesseract",
      confidence: 91,
      photos: 1,
      lowConfidence: false,
      origin: null,
      reading: { verdict: "trusted", reason: null, label: null, found: null, expected: null },
    });
    expect(v.read).not.toHaveBeenCalled();
  });

  it("asks the model only when the local confidence is low, and marks the answer as the model's, with its run id", async () => {
    const r = await readPhotoText(images, {
      ocr: engine(long, 41),
      vision: vision({
        text: "Texte lu par le modèle : le locateur loue au locataire un logement",
        runId: "run-9",
        model: "llava",
      }),
      rules: VERIKORA_OCR_RULES,
    });
    expect(r.text).toBe("Texte lu par le modèle : le locateur loue au locataire un logement");
    expect(r.source).toEqual({
      kind: "vision",
      by: "sovkora",
      runId: "run-9",
      model: "llava",
      localConfidence: 41,
      photos: 1,
      origin: null,
      reading: { verdict: "trusted", reason: null, label: null, found: null, expected: null },
    });
  });

  it("asks the model when there is almost no text, even if the engine is sure of it", async () => {
    const v = vision({ text: "plein de texte lu", runId: "r1", model: null });
    expect(
      (await readPhotoText(images, { ocr: engine("Bail", 95), vision: v, rules: VERIKORA_OCR_RULES })).source.kind,
    ).toBe("vision");
  });

  it("keeps the local text, flagged low-confidence, when no model is available or it fails", async () => {
    for (const v of [
      undefined,
      null,
      vision(null),
      { read: async () => Promise.reject(new Error("down")) } as VisionReader,
    ]) {
      const r = await readPhotoText(images, { ocr: engine(long, 41), vision: v, rules: VERIKORA_OCR_RULES });
      expect(r.text).toBe(long);
      expect(r.source).toMatchObject({ kind: "ocr", lowConfidence: true, confidence: 41 });
    }
  });

  it("carries where the photo comes from, for the panel and the note", async () => {
    const origin = { software: "Adobe Photoshop", device: null, takenAt: null, modifiedAt: null, hadGps: false };
    expect(
      (await readPhotoText(images, { ocr: engine(long, 90), rules: VERIKORA_OCR_RULES, origin })).source,
    ).toMatchObject({ origin });
  });

  describe("the reading check decides, whatever the engine's confidence", () => {
    const RECEIPT =
      "Receipt of the month\nDate paid: Nov 14, 2026\nSubtotal $50.00\nQST (9.975%) $4.99\nGST (5%) $2.50\nTotal $57.49 USD";
    const LOST =
      "Receipt of the month\nDate paid: Nov 14, 2026\nSubtotal\nQST (9.975%)\nGST (5%)\nTotal USD\nThank you";

    it("records « trusted » on a confident reading whose amounts add up", async () => {
      const r = await readPhotoText(images, { ocr: engine(RECEIPT, 91), rules: VERIKORA_OCR_RULES, kind: "invoice" });
      expect(r.source).toMatchObject({ reading: { verdict: "trusted", reason: null } });
    });

    it("refuses a reading at confidence 78 that lost its amounts (the photo of a screen), naming the first one lost", async () => {
      const r = await readPhotoText(images, { ocr: engine(LOST, 78), rules: VERIKORA_OCR_RULES, kind: "invoice" });
      expect(r.source).toMatchObject({
        kind: "ocr",
        lowConfidence: false,
        reading: { verdict: "refused", reason: "AMOUNTS_MISSING", label: "subtotal" },
      });
    });

    it("refuses at confidence 90 amounts that do not add up, with both figures", async () => {
      const r = await readPhotoText(images, {
        ocr: engine(RECEIPT.replace("$57.49", "$51.49"), 90),
        rules: VERIKORA_OCR_RULES,
        kind: "invoice",
      });
      expect(r.source).toMatchObject({
        reading: { verdict: "refused", reason: "TOTALS_DO_NOT_ADD", label: "total", found: 5149, expected: 5749 },
      });
    });

    it("holds a lease to the general checks only, refuses lost amounts when no kind is named, and takes the kind from the text when the upload names none", async () => {
      const lease = await readPhotoText(images, { ocr: engine(LOST, 78), rules: VERIKORA_OCR_RULES, kind: "lease" });
      expect(lease.source).toMatchObject({ reading: { verdict: "trusted" } });
      const unknown = await readPhotoText(images, { ocr: engine(LOST, 78), rules: VERIKORA_OCR_RULES });
      expect(unknown.source).toMatchObject({ reading: { verdict: "refused", reason: "AMOUNTS_MISSING" } });
      const inferred = await readPhotoText(images, {
        ocr: engine(LOST, 78),
        rules: VERIKORA_OCR_RULES,
        kindOf: () => "invoice",
      });
      expect(inferred.source).toMatchObject({ reading: { verdict: "refused", reason: "AMOUNTS_MISSING" } });
    });

    it("refuses an issue date after the upload day when the day is given", async () => {
      const r = await readPhotoText(images, {
        ocr: engine(RECEIPT, 90),
        rules: VERIKORA_OCR_RULES,
        kind: "invoice",
        today: "2026-11-01",
      });
      expect(r.source).toMatchObject({ reading: { verdict: "refused", reason: "ISSUED_AFTER_UPLOAD" } });
    });

    it("refuses a low local reading that no model replaced, and checks a model's reading too", async () => {
      const low = await readPhotoText(images, { ocr: engine(RECEIPT, 30), rules: VERIKORA_OCR_RULES, kind: "invoice" });
      expect(low.source).toMatchObject({ reading: { verdict: "refused", reason: "LOW_CONFIDENCE" } });
      const model = await readPhotoText(images, {
        ocr: engine(RECEIPT, 30),
        vision: vision({ text: LOST, runId: "r", model: null }),
        rules: VERIKORA_OCR_RULES,
        kind: "invoice",
      });
      expect(model.source).toMatchObject({
        kind: "vision",
        reading: { verdict: "refused", reason: "AMOUNTS_MISSING" },
      });
    });
  });
});
