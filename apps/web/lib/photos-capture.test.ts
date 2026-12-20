import { readFileSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

import { createImageCleaner, VERIKORA_IMAGE_RULES } from "./images";
import { photoOfPage } from "./images/fixtures";
import type { OcrEngine } from "./ocr";
import { VERIKORA_OCR_RULES } from "./ocr";

type TextOf = () => Promise<{ text: string; source: unknown }>;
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
 * The capture route's two corpus cases (VER-019, S2), on the fictional cast: the photo of a screen (HEIC) whose reading was
 * RECORDED from Tesseract at confidence 78 with its amounts lost, and its blurred copy. No engine runs: the reading is the recorded one.
 */
const RECORDED_SCREEN_READING = [
  "Runway AI receipt",
  "Date paid: Nov 14, 2026",
  "Subtotal",
  "QST (9.975%)",
  "GST (5%)",
  "Total USD",
  "Thank you for your business",
].join("\n");
const recorded: OcrEngine = {
  name: "tesseract",
  read: async () => ({
    text: RECORDED_SCREEN_READING,
    confidence: 78,
    pages: [{ text: RECORDED_SCREEN_READING, confidence: 78 }],
  }),
};
const deps = (ocr: OcrEngine): PhotoDeps => ({
  cleaner: createImageCleaner(VERIKORA_IMAGE_RULES),
  ocr,
  vision: null,
  ocrRules: VERIKORA_OCR_RULES,
  imageRules: VERIKORA_IMAGE_RULES,
});
const screenPhoto = {
  name: "IMG_screen.heic",
  type: "image/heic",
  bytes: new Uint8Array(readFileSync(join(__dirname, "images", "samples", "page.heic"))),
};

describe("the capture of the photo of a screen, with its recorded reading", () => {
  it("answers PHOTO_NOT_READ although the engine's confidence (78) is above the floor (70), and no text is given on", async () => {
    await storePhotos("owner", [screenPhoto], "auto", { deps: deps(recorded) });
    const error = await (captured.textOf as TextOf)().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ReadingRefused);
    expect(error).toMatchObject({
      status: 422,
      body: { code: "PHOTO_NOT_READ", reading: { verdict: "refused", reason: "AMOUNTS_MISSING", label: "subtotal" } },
    });
  });

  it("the blurred copy is refused with PHOTO_BLURRY before anything is read", async () => {
    const read = vi.fn(recorded.read);
    const blurred = new Uint8Array(
      await sharp(await photoOfPage())
        .blur(6)
        .jpeg()
        .toBuffer(),
    );
    await expect(
      storePhotos("owner", [{ name: "blur.jpg", type: "image/jpeg", bytes: blurred }], "auto", {
        deps: deps({ name: "tesseract", read }),
      }),
    ).rejects.toMatchObject({ status: 422, body: { code: "PHOTO_BLURRY", photo: 1 } });
    expect(read).not.toHaveBeenCalled();
  });
});
