import type { Anomaly, FraudReport } from "./forensics";
import { pdfSignal } from "./forensics-signal";
import type { Signal } from "./index";

/**
 * Document forensics, slice 2 (krizaka-internal#6): the typography of a page's numbers. Pure: the text runs come from a reader
 * (a port, pdf.js in apps/web), never from here. A page whose amounts share one face and one size, and one amount that does
 * not, is a signal for a person to look at it, not a verdict.
 */
export interface TextRun {
  /** 1-based page. */
  page: number;
  text: string;
  /** The face's name as the file declares it. */
  font: string;
  size: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A page needs this many amounts before it has a norm; fewer and nothing is judged. */
// @fixed: below four amounts a "usual" face is a coin toss, so no claim is made.
export const MIN_AMOUNTS_PER_PAGE = 4;
/** The share of a page's amounts the usual face must hold to be a norm. */
// @fixed: a majority of three in four, so a page printed in two faces by design is left alone.
export const NORM_SHARE = 0.75;
// @fixed: a size gap under half a point is rounding, not retyping.
const SIZE_TOLERANCE = 0.5;

const isAmount = (text: string): boolean => /\d/.test(text) && !/[a-z]{3,}/i.test(text);

function norm<T>(values: readonly T[]): { value: T; share: number } {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const [value, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] as [T, number];
  return { value, share: count / values.length };
}

function pageAnomalies(page: number, amounts: readonly TextRun[]): Anomaly[] {
  if (amounts.length < MIN_AMOUNTS_PER_PAGE) {
    return [];
  }
  const font = norm(amounts.map((r) => r.font));
  const size = norm(amounts.map((r) => r.size));
  const found: Anomaly[] = [];
  for (const r of amounts) {
    const wrongFont = font.share >= NORM_SHARE && r.font !== font.value;
    const wrongSize = size.share >= NORM_SHARE && Math.abs(r.size - size.value) > SIZE_TOLERANCE;
    if (!wrongFont && !wrongSize) {
      continue;
    }
    const why = wrongFont
      ? `« ${r.text.trim()} » is set in ${r.font}, the other amounts of the page in ${font.value}`
      : `« ${r.text.trim()} » is set at ${r.size} pt, the other amounts of the page at ${size.value} pt`;
    found.push({
      kind: "font-mismatch",
      level: "unusual",
      page,
      bbox: { x: r.x, y: r.y, width: r.width, height: r.height },
      evidence: why,
    });
  }
  return found;
}

export function analyseTextRuns(runs: readonly TextRun[]): Anomaly[] {
  const pages = [...new Set(runs.map((r) => r.page))].sort((a, b) => a - b);
  return pages.flatMap((page) =>
    pageAnomalies(
      page,
      runs.filter((r) => r.page === page && isAmount(r.text)),
    ),
  );
}

export type Box = [number, number, number, number];

/** A rectangle the page fills, with how many text runs of the page were drawn before it (the order of the content stream). */
export interface PageFill {
  page: number;
  /** `[x0, y0, x1, y1]` in PDF points. */
  box: Box;
  after: number;
}

/** An annotation of a page: its subtype (`FreeText`, `Stamp`, `Link`…) and its box. */
export interface PageAnnotation {
  page: number;
  subtype: string;
  box: Box;
}

/** What the isolated worker reads of a page besides its text: the filled rectangles and the annotations. */
export interface PageMarks {
  fills: PageFill[];
  annotations: PageAnnotation[];
}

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

const boxOfRun = (r: TextRun): Box => [r.x, r.y, r.x + r.width, r.y + r.height];
const centreIn = (r: TextRun, box: Box): boolean => {
  const [cx, cy] = [r.x + r.width / 2, r.y + r.height / 2];
  return cx >= box[0] && cx <= box[2] && cy >= box[1] && cy <= box[3];
};
const overlaps = (a: Box, b: Box): boolean => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const union = (boxes: readonly Box[]): Box => [
  Math.min(...boxes.map((b) => b[0])),
  Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])),
  Math.max(...boxes.map((b) => b[3])),
];

/** The annotation subtypes that put visible marks on a page: a link or a widget draws nothing over a figure. */
const MARKING_ANNOTATIONS = new Set(["FreeText", "Stamp"]);

function maskSignal(page: number, runs: readonly TextRun[], fill: PageFill): Signal[] {
  const inside = runs.map((r, i) => ({ r, i })).filter(({ r }) => centreIn(r, fill.box));
  const over = inside.filter(({ i }) => i >= fill.after).map(({ r }) => r);
  const covered = inside.filter(({ i }) => i < fill.after);
  if (over.length === 0 || covered.length === 0) return [];
  const field = figureField(over.map((r) => r.text).join(" "));
  return [
    pdfSignal(
      "PDF-LAYER-001",
      "mask",
      "unusual",
      `Text is drawn over a filled rectangle that covers other text on page ${page}.`,
      { page, box: union(over.map(boxOfRun)), ...(field ? { field } : {}) },
    ),
  ];
}

function annotationSignal(a: PageAnnotation, runs: readonly TextRun[]): Signal[] {
  if (!MARKING_ANNOTATIONS.has(a.subtype)) return [];
  const figure = runs.find((r) => /\d/.test(r.text) && overlaps(boxOfRun(r), a.box));
  if (!figure) return [];
  const field = figureField(figure.text);
  return [
    pdfSignal(
      "PDF-LAYER-001",
      "annotation",
      "observed",
      `A ${a.subtype} annotation sits over a figure on page ${a.page}.`,
      {
        page: a.page,
        box: a.box,
        ...(field ? { field } : {}),
      },
    ),
  ];
}

/** PDF-LAYER-001: text drawn over a filled rectangle that covers other text; a FreeText or Stamp annotation over a figure (reported as an annotation, which a signature or a stamp also is). */
export function analyseTextLayers(runs: readonly TextRun[], marks: PageMarks): Signal[] {
  const onPage = (page: number) => runs.filter((r) => r.page === page);
  return [
    ...marks.fills.flatMap((f) => maskSignal(f.page, onPage(f.page), f)),
    ...marks.annotations.flatMap((a) => annotationSignal(a, onPage(a.page))),
  ];
}

const DIGITS_ONLY = /^[\d\s.,'$€-]+$/;
// @fixed: a quarter of the text size: glyph runs of one figure touch; further apart they are two figures.
const TOUCHING = 0.25;
// @fixed: a figure of fewer than three pieces has no majority to differ from.
const MIN_PIECES = 3;
const SUBSET_PREFIX = /^[A-Z]{6}\+/;

const baseFace = (font: string): string => font.replace(SUBSET_PREFIX, "");

/** The glyph runs of digits that touch on one baseline, left to right: the pieces of one figure. */
function figuresOf(runs: readonly TextRun[]): TextRun[][] {
  const pieces = runs
    .filter((r) => DIGITS_ONLY.test(r.text) && /\d/.test(r.text))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const figures: TextRun[][] = [];
  for (const r of pieces) {
    const last = figures.at(-1)?.at(-1);
    const joins =
      last && Math.abs(r.y - last.y) <= TOUCHING * r.size && Math.abs(r.x - (last.x + last.width)) <= TOUCHING * r.size;
    if (joins) figures.at(-1)?.push(r);
    else figures.push([r]);
  }
  return figures.filter((f) => f.length >= MIN_PIECES);
}

const majority = <T>(values: readonly T[]): T | null => {
  const value = norm(values);
  return value.share > 0.5 ? value.value : null;
};

/** How a piece differs from the majority of its figure: another face, another subset of the same face, or another size; null when it does not. */
function difference(piece: TextRun, face: string | null, size: number | null): "face" | "subset" | "size" | null {
  if (face !== null && piece.font !== face) return baseFace(piece.font) === baseFace(face) ? "subset" : "face";
  return size !== null && Math.abs(piece.size - size) > SIZE_TOLERANCE ? "size" : null;
}

function figureSignals(page: number, figure: readonly TextRun[]): Signal[] {
  const face = majority(figure.map((r) => r.font));
  const size = majority(figure.map((r) => r.size));
  const field = figureField(figure.map((r) => r.text).join(""));
  return figure.flatMap((piece) => {
    const how = difference(piece, face, size);
    if (!how) return [];
    return [
      pdfSignal(
        "PDF-FONT-002",
        how,
        "unusual",
        `Inside a figure on page ${page}, one glyph run has a different ${how === "size" ? "size" : how === "subset" ? "font subset" : "font"} from its neighbours.`,
        { page, box: boxOfRun(piece), ...(field ? { field } : {}) },
      ),
    ];
  });
}

/** PDF-FONT-002: inside a run of digits, a glyph run in a font, subset or size different from its neighbours. */
export function analyseMixedFigures(runs: readonly TextRun[]): Signal[] {
  const pages = [...new Set(runs.map((r) => r.page))].sort((a, b) => a - b);
  return pages.flatMap((page) => figuresOf(runs.filter((r) => r.page === page)).flatMap((f) => figureSignals(page, f)));
}

/** Adds the typography findings, and the signals of the layers and the mixed figures, to a report read from the bytes. */
export function withTextRuns(report: FraudReport, runs: readonly TextRun[], marks?: PageMarks): FraudReport {
  const found = analyseTextRuns(runs);
  const signals = [...analyseTextLayers(runs, marks ?? { fills: [], annotations: [] }), ...analyseMixedFigures(runs)];
  if (found.length === 0 && signals.length === 0) {
    return report;
  }
  return {
    ...report,
    anomalies: [...report.anomalies, ...found],
    signals: [...report.signals, ...signals],
  };
}
