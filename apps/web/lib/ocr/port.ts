/**
 * The OCR ports (ADR-0010). Generic on purpose — no import from this app, so another Krizaka product can lift the folder.
 * `OcrEngine` reads text out of cleaned page images locally, for nothing (Tesseract, fra + eng). `VisionReader` is the
 * fallback a product may supply (Sovkora's vision model) for what the local engine cannot read; it is asked only when the
 * local confidence is low, and what it returns is always marked as such. Neither ever decides what the text means.
 */
/** One recognised word and where it sits on the page image, in the image's pixels (origin top left). */
export interface OcrWord {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrPage {
  text: string;
  /** 0–100, as the engine reports it. */
  confidence: number;
  /** The words with their boxes, in reading order: what lets a finding be lit on the photo (an invisible text layer in the stored PDF). */
  words?: OcrWord[];
}

export interface OcrResult {
  text: string;
  /** 0–100, over the whole document (pages weighted by the amount of text). */
  confidence: number;
  pages: OcrPage[];
}

export interface OcrEngine {
  readonly name: string;
  read(images: readonly Uint8Array[], languages: readonly string[]): Promise<OcrResult>;
}

/** A model's reading of the pages, with the run that produced it. Null: the fallback is not available (not an error). */
export interface VisionResult {
  text: string;
  runId: string;
  model: string | null;
}
export interface VisionReader {
  read(images: readonly Uint8Array[], languages: readonly string[]): Promise<VisionResult | null>;
}

/** What a document kind that carries amounts is held to: the labels that name them and how far the sum may drift (cents). */
export interface AmountRules {
  /** How far, in cents, the sum may drift from the total and a tax from its stated rate of the subtotal (the rounding of a tax line). */
  toleranceCents: number;
  labels: { subtotal: RegExp; total: RegExp; tax: RegExp };
  /** Where a line carrying several taxes is cut (a global look-ahead on the kind's tax names): one row per tax. */
  rowStart: RegExp;
  /** A line that names a tax but holds no amount (« GST/HST No. 123456789 RT0001 »): never an amount row. Tested on the whole line, before it is cut. */
  notAnAmount: RegExp;
  /** A line that is a registration number alone (« 123456789 RT0001 »): the tax label with no figure above it introduces it, and is no amount row. */
  registration: RegExp;
}

/** The reading check of one document kind, as DATA: a kind with nothing here gets only the general checks (text, confidence). */
export interface KindReadingRules {
  /** The kind carries amounts that must be found and add up; null: it does not, however a « Taxes » line reads. */
  amounts: AmountRules | null;
  /** The kind's data names an issue and a due date: a date written but unreadable refuses the reading. */
  dates: boolean;
  /** The kind's amounts are in one currency: two currencies named on the page refuse the reading. */
  oneCurrency: boolean;
}

/** The rules, as DATA (lib/ocr/rules.ts). */
export interface OcrRules {
  languages: readonly string[];
  /** Below this confidence (or fewer characters than `minChars`) the local reading is not trusted. */
  minConfidence: number;
  minChars: number;
  /** Per document kind (the kinds of the product); a kind absent, or not known yet, is held to the general checks only. */
  kinds: Readonly<Record<string, KindReadingRules>>;
}

/** Where a document's text came from, kept with the document and shown wherever it is shown (« Ce document », the closing note). */
export interface PhotoOrigin {
  software: string | null;
  device: string | null;
  takenAt: string | null;
  modifiedAt: string | null;
  hadGps: boolean;
}

/** The reading check's decision on a photo, kept with the document (amounts in cents). The wire contract is core's `readingDecision`. */
export interface ReadingDecision {
  verdict: "trusted" | "refused";
  reason: string | null;
  label: "subtotal" | "total" | "tax" | null;
  found: number | null;
  expected: number | null;
}

export type TextSource =
  | {
      kind: "ocr";
      engine: string;
      confidence: number;
      photos: number;
      lowConfidence: boolean;
      origin: PhotoOrigin | null;
      reading?: ReadingDecision;
    }
  | {
      kind: "vision";
      by: "sovkora";
      runId: string;
      model: string | null;
      localConfidence: number;
      photos: number;
      origin: PhotoOrigin | null;
      reading?: ReadingDecision;
    };

export class OcrError extends Error {
  constructor(
    readonly code: "OCR_FAILED" | "OCR_TIMEOUT",
    cause?: unknown,
  ) {
    super(code, { cause });
  }
}
