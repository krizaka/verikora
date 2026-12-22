import { localDay } from "@krizaka/intl";
import { type DocumentKind, type PhotoOrigin, READING_VERDICT, type TextSource } from "@verikora/core";

import { inspectUpload, kindFromNature, type StoragePolicy, storeDocument } from "./documents";
import { HttpError, refuse } from "./http";
import {
  createImageCleaner,
  type ImageCleaner,
  ImageError,
  type ImageRules,
  pagesToPdf,
  type PhotoFacts,
  type PhotoKind,
  type QualityProblem,
  qualityProblem,
  VERIKORA_IMAGE_RULES,
} from "./images";
import { logError } from "./log";
import {
  type OcrEngine,
  type OcrRules,
  readPhotoText,
  tesseractEngine,
  VERIKORA_OCR_RULES,
  type VisionReader,
} from "./ocr";
import { sniff } from "./preflight/inspector";
import type { PreflightRules } from "./preflight/port";
import { VERIKORA_RULES } from "./preflight/rules";
import { ReadingRefused } from "./reading-refused";
import { LAW_TIME_ZONE } from "./rulesets";
import { understanding } from "./understanding";

/**
 * Photos of a document become ONE document (ADR-0010): each is checked by the pre-flight (real type by its bytes, pixel limit),
 * cleaned (orientation, skew, crop, metadata dropped), assembled into a PDF, and its text is read locally (Tesseract); a model
 * reads it instead only when the local reading is not reliable and one is configured. The stored file is the clean PDF — the
 * original photos, with their GPS and device data, are never kept.
 */
export interface PhotoFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

export interface PhotoDeps {
  cleaner: ImageCleaner;
  ocr: OcrEngine;
  /** Sovkora's vision model, when a Studio for it is configured. None today: the local reading stands, flagged when it is weak. */
  vision: VisionReader | null;
  ocrRules: OcrRules;
  imageRules: ImageRules;
}

export const defaultPhotoDeps = (): PhotoDeps => ({
  cleaner: createImageCleaner(VERIKORA_IMAGE_RULES),
  ocr: tesseractEngine(),
  vision: null,
  ocrRules: VERIKORA_OCR_RULES,
  imageRules: VERIKORA_IMAGE_RULES,
});

/** The pre-flight reasons that have a photo-specific code. */
const PHOTO_CODE_OF_REASON: Partial<Record<string, string>> = { CORRUPT: "UNREADABLE_IMAGE" };

/** The pre-flight for one photo: a damaged photo keeps the photo code the page translates, not the generic file one. */
async function inspectPhoto(
  file: { name: string; type: string; bytes: Uint8Array },
  rules: PreflightRules,
): ReturnType<typeof inspectUpload> {
  try {
    return await inspectUpload({ name: file.name, type: file.type, size: file.bytes.length }, file.bytes, rules);
  } catch (error) {
    const reason = error instanceof HttpError ? String(error.body.reason) : "";
    const photoCode = PHOTO_CODE_OF_REASON[reason];
    if (photoCode) throw refuse(422, photoCode, "This photo cannot be read", { reason });
    throw error;
  }
}

/** The code the page translates (messages `console.errors.*`) for each thing a photo can be refused for. */
export const PHOTO_QUALITY_CODE: Record<QualityProblem, string> = {
  BLURRY: "PHOTO_BLURRY",
  GLARE: "PHOTO_GLARE",
  CUT_OFF: "PHOTO_CUT_OFF",
};

/** The page found inside a larger frame is too small, in pixels, to be read: the person takes it closer (or sends the PDF). */
const tooSmall = (page: { width: number; height: number; steps: { cropped: boolean } }, rules: ImageRules): boolean =>
  page.steps.cropped && Math.min(page.width, page.height) < rules.minCroppedSide;

const IMAGE_KINDS = new Set<string>(["png", "jpeg", "heic", "webp"]);

/** Whether the bytes are a photo (PNG, JPEG, HEIC, WebP) — by their signature, never the name or the type the browser declared. */
export const isPhoto = (bytes: Uint8Array): boolean => IMAGE_KINDS.has(sniff(bytes));

/** Where the photos come from, as one record: the first value found on any photo, GPS if any carried it. */
function originOf(all: readonly PhotoFacts[]): PhotoOrigin | null {
  const pick = <K extends "software" | "device" | "takenAt" | "modifiedAt">(key: K) =>
    all.map((f) => f[key]).find(Boolean) ?? null;
  const origin = {
    software: pick("software"),
    device: pick("device"),
    takenAt: pick("takenAt"),
    modifiedAt: pick("modifiedAt"),
    hadGps: all.some((f) => f.hadGps),
  };
  return origin.software || origin.device || origin.takenAt || origin.modifiedAt || origin.hadGps ? origin : null;
}

/** Runs the cleaning of the photos within the time the request has: past it, the photo is refused with its reason (PHOTO_TOO_SLOW), not left to the proxy's silent 504. */
async function withinBudget<T>(work: Promise<T>, budgetMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(refuse(422, "PHOTO_TOO_SLOW", "The photos took too long to prepare", { budgetMs })),
      budgetMs,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

type Cleaned = Awaited<ReturnType<ImageCleaner["clean"]>>;

/** Each photo checked, cleaned and held to the quality gate, in order. */
async function cleanPhotos(files: readonly PhotoFile[], rules: PreflightRules, deps: PhotoDeps): Promise<Cleaned[]> {
  const cleaned: Cleaned[] = [];
  for (const [index, file] of files.entries()) {
    const { fileKind } = await inspectPhoto(file, rules);
    if (!IMAGE_KINDS.has(fileKind))
      throw refuse(415, "UNSUPPORTED_TYPE", "Photos only: a PDF or a text file is sent on its own");
    try {
      cleaned.push(await deps.cleaner.clean({ bytes: file.bytes, kind: fileKind as PhotoKind }));
    } catch (error) {
      throw error instanceof ImageError ? refuse(422, error.code, "This photo cannot be read") : error;
    }
    if (tooSmall(cleaned.at(-1)!.page, deps.imageRules)) {
      throw refuse(422, "PHOTO_TOO_SMALL", `Photo ${index + 1} is too small in the picture to be read`, {
        photo: index + 1,
      });
    }
    // The quality gate (verikora#8): a photo too blurred, glared or cut off is refused with what to do, before anything is stored or read.
    const problem = qualityProblem(cleaned.at(-1)!.page.quality, deps.imageRules.quality);
    if (problem)
      throw refuse(422, PHOTO_QUALITY_CODE[problem], `Photo ${index + 1} cannot be read: ${problem}`, {
        photo: index + 1,
      });
  }
  return cleaned;
}

/** The text of the cleaned photos, read and held to the reading check: a refused reading is a `ReadingRefused`, never text. */
async function readCleaned(
  cleaned: readonly Cleaned[],
  ctx: { deps: PhotoDeps; origin: PhotoOrigin | null; today: string | undefined; kind: DocumentKind | null },
): Promise<{ text: string; source: TextSource; file?: Uint8Array }> {
  const { deps, origin, today, kind } = ctx;
  try {
    const read = await readPhotoText(
      cleaned.map((c) => c.page.jpeg),
      {
        ocr: deps.ocr,
        vision: deps.vision,
        rules: deps.ocrRules,
        origin,
        today,
        kind,
        kindOf: (text) => kindFromNature(understanding.understand(text, { pages: cleaned.length }).nature?.id ?? null),
      },
    );
    // The reading check (VER-019): a reading that fails it is never analysed and never kept as text; the document is flagged for a human.
    if (read.source.reading?.verdict === READING_VERDICT.refused) {
      throw new ReadingRefused(read.source);
    }
    // The file kept carries the recognised words, invisible, where they sit on each photo: a finding's passage is lit on the photo
    // like on a text PDF (verikora#8). Its identity (duplicates) stays that of the photos alone.
    return {
      text: read.text,
      source: read.source,
      ...(read.words?.some((w) => w.length)
        ? {
            file: await pagesToPdf(
              cleaned.map((c) => c.page),
              read.words,
            ),
          }
        : {}),
    };
  } catch (error) {
    if (error instanceof ReadingRefused) {
      throw error;
    }
    logError("[verikora] reading a photo failed:", error);
    throw refuse(422, "OCR_FAILED", "The text of this photo could not be read");
  }
}

export async function storePhotos(
  ownerId: string,
  files: readonly PhotoFile[],
  requested: DocumentKind | "auto",
  options: { policy?: StoragePolicy; deps?: PhotoDeps; defer?: boolean } = {},
): Promise<Awaited<ReturnType<typeof storeDocument>>> {
  const deps = options.deps ?? defaultPhotoDeps();
  const rules: PreflightRules = options.policy?.rules ?? VERIKORA_RULES;
  if (files.length === 0) throw refuse(400, "BAD_REQUEST", "At least one photo is expected");
  if (files.length > deps.imageRules.maxPhotos)
    throw refuse(422, "TOO_MANY_PHOTOS", `At most ${deps.imageRules.maxPhotos} photos make one document`);

  const cleaned = await withinBudget(cleanPhotos(files, rules, deps), deps.imageRules.cleanBudgetMs);

  const pdf = await pagesToPdf(cleaned.map((c) => c.page));
  const origin = originOf(cleaned.map((c) => c.facts));
  const name = `${files[0]!.name.replace(/\.[^.]+$/, "") || "photo"}.pdf`;
  // The photos' own pre-flight has passed; the PDF made of them is held to the same size and page limits, whatever kinds the workspace allows.
  const policy = options.policy
    ? { ...options.policy, rules: { ...rules, allowedKinds: [...new Set([...rules.allowedKinds, "pdf" as const])] } }
    : undefined;
  return storeDocument(
    ownerId,
    { name, type: "application/pdf", size: pdf.length },
    pdf,
    requested,
    policy,
    () =>
      readCleaned(cleaned, {
        deps,
        origin,
        kind: requested === "auto" ? null : requested,
        today: options.policy ? localDay(options.policy.now, LAW_TIME_ZONE) : undefined,
      }),
    // The reading (Tesseract, up to its own 90 s) is the slow part: the upload route has it run after the 202 (krizaka-internal#4056).
    { defer: options.defer === true },
  );
}
