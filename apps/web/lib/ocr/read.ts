import { READING_VERDICT } from "@verikora/core";

import type { OcrEngine, OcrRules, OcrWord, PhotoOrigin, ReadingDecision, TextSource, VisionReader } from "./port";
import { readingFinding } from "./reading-check";

/**
 * Reads the text of cleaned photos: the local engine first (free); the vision fallback only when the local reading is not
 * trusted (low confidence, or almost no text), and only if one is configured. The answer says which one read it — a model's
 * reading is never presented as the local engine's. A fallback that fails or is unavailable leaves the local text, flagged.
 * Whichever read it, the reading check then decides on the CONTENT (amounts, dates, currency: lib/ocr/reading-check.ts) and the
 * decision goes with the source: the engine's confidence is a floor, never what makes a reading trusted (VER-019).
 */
export async function readPhotoText(
  images: readonly Uint8Array[],
  deps: {
    ocr: OcrEngine;
    vision?: VisionReader | null;
    rules: OcrRules;
    origin?: PhotoOrigin | null;
    /** The upload day (`YYYY-MM-DD`), for the issue date that cannot be after it; none: that check is skipped. */
    today?: string;
    /** The document kind the upload names (`lease`, `invoice`…); none (« auto », not known yet): the general checks only. */
    kind?: string | null;
    /** What the text turns out to be, asked only when the upload names no kind (« auto »); null: still not known. */
    kindOf?: (text: string) => string | null;
  },
): Promise<{ text: string; source: TextSource; words?: OcrWord[][] }> {
  const read = await chooseReading(images, deps);
  const finding = readingFinding(
    {
      text: read.text,
      source: read.source,
      mimeType: "application/pdf",
      today: deps.today,
      kind: deps.kind ?? deps.kindOf?.(read.text) ?? null,
    },
    deps.rules,
  );
  const reading: ReadingDecision = finding
    ? {
        verdict: READING_VERDICT.refused,
        reason: finding.code,
        label: finding.label,
        found: finding.found,
        expected: finding.expected,
      }
    : { verdict: READING_VERDICT.trusted, reason: null, label: null, found: null, expected: null };
  return { ...read, source: { ...read.source, reading } };
}

async function chooseReading(
  images: readonly Uint8Array[],
  deps: { ocr: OcrEngine; vision?: VisionReader | null; rules: OcrRules; origin?: PhotoOrigin | null },
): Promise<{ text: string; source: TextSource; words?: OcrWord[][] }> {
  const { ocr, vision, rules } = deps;
  const origin = deps.origin ?? null;
  const local = await ocr.read(images, rules.languages);
  const trusted = local.confidence >= rules.minConfidence && local.text.replace(/\s/g, "").length >= rules.minChars;
  // The words with their boxes go along only with the local reading: they are what its text was made of.
  const words = local.pages.map((p) => p.words ?? []);
  if (trusted)
    return {
      text: local.text,
      words,
      source: {
        kind: "ocr",
        engine: ocr.name,
        confidence: Math.round(local.confidence),
        photos: images.length,
        lowConfidence: false,
        origin,
      },
    };
  const remote = vision ? await vision.read(images, rules.languages).catch(() => null) : null;
  if (remote?.text.trim())
    return {
      text: remote.text,
      source: {
        kind: "vision",
        by: "sovkora",
        runId: remote.runId,
        model: remote.model,
        localConfidence: Math.round(local.confidence),
        photos: images.length,
        origin,
      },
    };
  return {
    text: local.text,
    words,
    source: {
      kind: "ocr",
      engine: ocr.name,
      confidence: Math.round(local.confidence),
      photos: images.length,
      lowConfidence: true,
      origin,
    },
  };
}
