import { z } from "zod";

/**
 * The three levels of ADR-0014, in words, never a number: what was seen, what is unusual, what two facts of the file contradict.
 * No score, no total, no sort across documents. Only a contradiction between two facts of the file may be `inconsistent`.
 */
export const SIGNAL_LEVELS = ["observed", "unusual", "inconsistent"] as const;
export const signalLevel = z.enum(SIGNAL_LEVELS);
export type SignalLevel = z.infer<typeof signalLevel>;

/** Where a signal sits: the shape of `Signal.evidence` of the report. Never a value of the document. */
export interface PdfSignalEvidence {
  page?: number;
  box?: [number, number, number, number];
  revision?: number;
  objectRef?: string;
  field?: string;
}

/** A signal read from a PDF, in the shape of the report's `Signal`. */
export interface PdfSignal {
  signalId: string;
  variant: string;
  level: string;
  family: string;
  observation: string;
  evidence: PdfSignalEvidence;
}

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
  evidence: PdfSignalEvidence,
): PdfSignal {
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

export type FigureField = "amount" | "date" | "name" | "number";

const allDigits = (part: string, length: number): boolean => part.length === length && /^\d+$/.test(part);

/** A date as a document prints it: `2026-10-31` or `31/10/2026`, one token. */
const isDateToken = (token: string): boolean => {
  const [dash, slash] = [token.split("-"), token.split("/")];
  return (
    (dash.length === 3 && allDigits(dash[0] ?? "", 4) && allDigits(dash[1] ?? "", 2) && allDigits(dash[2] ?? "", 2)) ||
    (slash.length === 3 && allDigits(slash[0] ?? "", 2) && allDigits(slash[1] ?? "", 2) && allDigits(slash[2] ?? "", 4))
  );
};

const AMOUNT_FIGURE = /\d[\d ,.]*[.,]\d{2}(?!\d)/;

/** What kind of figure a text is, or null when it is neither digits nor a word to name. */
export function figureField(text: string): FigureField | null {
  if (text.split(/\s+/).some(isDateToken)) return "date";
  if (AMOUNT_FIGURE.test(text)) return "amount";
  if (/\d/.test(text)) return "number";
  return /\p{L}{3,}/u.test(text) ? "name" : null;
}
