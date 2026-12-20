import { boxOf, figureField, type PdfSignal, type PdfSignalEvidence, pdfSignal } from "./forensics-signal";

/**
 * PDF-REV-002 (ADR-0014): what a later save of the file changed. Read from the bytes of the saves after the first, never from a
 * value of the document: the signal says which page, which object, and whether the replaced object draws an amount or a date.
 * Only streams written without compression are read; a compressed one is on the « not examined » list.
 */
interface PdfObject {
  num: number;
  revision: number;
  body: string;
}

const OBJECT_HEAD = /(\d{1,10}) \d{1,5} obj\b/g;
const REFERENCE = /(\d{1,10}) \d{1,5} R\b/g;
const DEFAULT_PAGE_BOX: readonly number[] = [0, 0, 612, 792];
// @fixed: pdf.js-free estimate of a glyph's advance, half an em, used only to size the box of a drawn string.
const GLYPH_EM = 0.5;
const MAX_TREE_DEPTH = 8;

const refsIn = (text: string): number[] => [...text.matchAll(REFERENCE)].map((m) => Number(m[1]));

/** Every object of the saves, with the save it was written in (1-based); the last one written under a number is the current one. */
export function readObjects(text: string): PdfObject[] {
  const found: PdfObject[] = [];
  text
    .split("%%EOF")
    .slice(0, -1)
    .forEach((segment, index) => {
      for (const head of segment.matchAll(OBJECT_HEAD)) {
        const from = (head.index ?? 0) + head[0].length;
        const end = segment.indexOf("endobj", from);
        if (end > from) found.push({ num: Number(head[1]), revision: index + 1, body: segment.slice(from, end) });
      }
    });
  return found;
}

const currentOf = (objects: readonly PdfObject[]): Map<number, PdfObject> =>
  new Map(objects.map((o) => [o.num, o] as const));

const isPage = (body: string): boolean => /\/Type\s*\/Page(?![a-z])/i.test(body);

/** The page numbers (1-based) of the page objects, in the order the page tree gives; a flat fallback when the tree is unreadable. */
function pageOrder(current: ReadonlyMap<number, PdfObject>): number[] {
  const visit = (num: number, depth: number): number[] => {
    const body = current.get(num)?.body ?? "";
    if (isPage(body)) return [num];
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(body)?.[1];
    if (kids === undefined || depth > MAX_TREE_DEPTH) return [];
    return refsIn(kids).flatMap((kid) => visit(kid, depth + 1));
  };
  const root = [...current.values()].find((o) => /\/Type\s*\/Pages\b/.test(o.body) && !/\/Parent\b/.test(o.body));
  const ordered = root ? visit(root.num, 0) : [];
  return ordered.length ? ordered : [...current.values()].filter((o) => isPage(o.body)).map((o) => o.num);
}

/** The content stream objects of a page object. */
function contentsOf(body: string): number[] {
  const value = /\/Contents\s*(\[[^\]]*\]|\d+ \d+ R)/.exec(body)?.[1];
  return value ? refsIn(value) : [];
}

const streamOf = (body: string): string | null => {
  const start = body.indexOf("stream");
  if (start < 0 || /\/Filter\b/.test(body.slice(0, start))) return null;
  const end = body.lastIndexOf("endstream");
  return end > start ? body.slice(start + "stream".length, end) : null;
};

// The string is bounded: an unclosed parenthesis in a hostile file costs a fixed number of steps, never the whole stream.
const SHOWN_STRING = /\(((?:[^)\\]|\\.){0,500})\)\s{0,8}Tj/g;

interface DrawnFigure {
  field: "amount" | "date";
  box: [number, number, number, number];
}

const TEXT_SIZE = /(\d{1,6}(?:\.\d{1,6})?)\s{1,8}Tf\b/g;
const TEXT_MOVE = /(-?\d{1,6}(?:\.\d{1,6})?)\s{1,8}(-?\d{1,6}(?:\.\d{1,6})?)\s{1,8}(?:Td|Tm)\b/g;

/** The size set by the last `Tf` before an offset, and the position set by the last `Td` or `Tm`. */
function textStateBefore(stream: string, at: number): { size: number; x: number; y: number } {
  const before = stream.slice(0, at);
  const move = [...before.matchAll(TEXT_MOVE)].at(-1);
  return {
    size: Number([...before.matchAll(TEXT_SIZE)].at(-1)?.[1] ?? 10),
    x: Number(move?.[1] ?? 0),
    y: Number(move?.[2] ?? 0),
  };
}

/** The figures a content stream draws (an amount or a date), with where, never what. */
export function drawnFigures(stream: string): DrawnFigure[] {
  const found: DrawnFigure[] = [];
  for (const shown of stream.matchAll(SHOWN_STRING)) {
    const text = shown[1] ?? "";
    const field = figureField(text);
    if (field !== "date" && field !== "amount") continue;
    const { size, x, y } = textStateBefore(stream, shown.index ?? 0);
    found.push({ field, box: boxOf(x, y, text.length * size * GLYPH_EM, size) });
  }
  return found;
}

interface PageChange {
  page: number;
  revision: number;
  objectRef: string;
  figure: DrawnFigure | undefined;
}

function changeOf(
  object: PdfObject,
  pageNumbers: readonly number[],
  current: ReadonlyMap<number, PdfObject>,
): PageChange | null {
  const owner = pageNumbers.find(
    (n) => n === object.num || contentsOf(current.get(n)?.body ?? "").includes(object.num),
  );
  if (owner === undefined) return null;
  // Only a replaced content stream is read for a figure: a replaced page object says nothing about what the page draws.
  const drawn = object.num === owner ? [] : drawnFigures(streamOf(object.body) ?? "");
  return {
    page: pageNumbers.indexOf(owner) + 1,
    revision: object.revision,
    objectRef: `${object.num} 0 R`,
    figure: drawn[0],
  };
}

/** The sentence, English, saying what was replaced and never what it said. */
function observationOf(change: PageChange): string {
  const drawn = change.figure?.field === "date" ? "a date" : "an amount";
  const what = change.figure ? ` and the replaced object draws ${drawn}` : "";
  return `Save ${change.revision} replaced an object of page ${change.page}${what}.`;
}

/** The pages a later save replaced, as signals; none for a save that only rewrites the information dictionary or adds a signature. */
export function revisionSignals(text: string, signed: boolean): PdfSignal[] {
  if (/\/Linearized\b/.test(text.slice(0, 1024))) return [];
  const objects = readObjects(text);
  const current = currentOf(objects);
  const pageNumbers = pageOrder(current);
  const changes = objects
    .filter((o) => o.revision > 1)
    .map((o) => changeOf(o, pageNumbers, current))
    .filter((c): c is PageChange => c !== null);
  return changes.map((change) => {
    const pageBody = current.get(pageNumbers[change.page - 1] ?? 0)?.body ?? "";
    const mediaBox =
      /\/MediaBox\s*\[([^\]]*)\]/.exec(pageBody)?.[1]?.trim().split(/\s+/).map(Number) ?? DEFAULT_PAGE_BOX;
    const box =
      change.figure?.box ?? ([mediaBox[0], mediaBox[1], mediaBox[2], mediaBox[3]] as PdfSignalEvidence["box"]);
    const level = signed || !change.figure ? "observed" : "unusual";
    return pdfSignal("PDF-REV-002", change.figure ? "figure" : "page", level, observationOf(change), {
      page: change.page,
      revision: change.revision,
      objectRef: change.objectRef,
      ...(change.figure ? { field: change.figure.field } : {}),
      ...(box ? { box } : {}),
    });
  });
}
