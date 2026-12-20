import type { SignalLevel } from "./forensics";
import type { Signal, SignalEvidence } from "./index";

/** The report words the levels of a signal (`Signal.level`), in French as the engine's own signals do. */
export const SIGNAL_LEVEL_WORD = {
  observed: "observé",
  unusual: "inhabituel",
  inconsistent: "incohérent",
} as const satisfies Record<SignalLevel, string>;

/** The words each signal of this slice carries in the interface: `console.analysis.traces.signals.<id>`. */
export const PDF_SIGNAL_VARIANTS = {
  "PDF-REV-002": ["figure", "page"],
  "PDF-META-005": ["xmpAbsent", "xmpAgrees", "xmpDiffers"],
  "PDF-LAYER-001": ["mask", "annotation"],
  "PDF-FONT-002": ["face", "subset", "size"],
} as const;
export type PdfSignalId = keyof typeof PDF_SIGNAL_VARIANTS;

const FAMILY_OF = {
  "PDF-REV-002": "history",
  "PDF-META-005": "history",
  "PDF-LAYER-001": "layout",
  "PDF-FONT-002": "layout",
} as const satisfies Record<PdfSignalId, string>;

/** One signal read from a PDF. The English sentence is the API and PDF text; the interface reads its own messages by `signalId`. Never a value of the document. */
export function pdfSignal(
  signalId: PdfSignalId,
  variant: string,
  level: SignalLevel,
  observation: string,
  evidence: SignalEvidence,
): Signal {
  return { signalId, variant, level: SIGNAL_LEVEL_WORD[level], family: FAMILY_OF[signalId], observation, evidence };
}

/** A box of the page as `[x0, y0, x1, y1]` in PDF points, from a corner and a size. */
export const boxOf = (x: number, y: number, width: number, height: number): [number, number, number, number] => [
  round2(x),
  round2(y),
  round2(x + width),
  round2(y + height),
];

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The things a PDF reading does not examine, said once: the interface words each id (`console.analysis.traces.notExaminedItems`). */
export const PDF_NOT_EXAMINED = [
  "compressedStreams",
  "rasterPages",
  "hiddenText",
  "glyphShapes",
  "appearanceStreams",
] as const;
export type PdfNotExamined = (typeof PDF_NOT_EXAMINED)[number];
