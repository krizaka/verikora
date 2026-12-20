import { formatOfMime, TEXT_SOURCE } from "@verikora/core";

import type { OcrRules, TextSource } from "./port";

/**
 * The reading gate (ADR VER-019, decision 3): deterministic, the host's. A document read from an image (OCR, or a PDF made of
 * images whose stray text is a few characters) is checked on its CONTENT before any rule runs on it: enough text, no flag from the
 * engine, every labelled amount of a receipt found and the amounts adding up to the cent. The engine's confidence is never enough
 * alone and a figure is never corrected. It is a consistency signal, not a proof: the document keeps « read from a photo ».
 */
export const READING_FAILURE = {
  tooLittle: "TOO_LITTLE_TEXT",
  lowConfidence: "LOW_CONFIDENCE",
  amountsMissing: "AMOUNTS_MISSING",
  totalsDoNotAdd: "TOTALS_DO_NOT_ADD",
  taxNotRateOfBase: "TAX_NOT_RATE_OF_BASE",
  dueBeforeIssue: "DUE_BEFORE_ISSUE",
  issuedAfterUpload: "ISSUED_AFTER_UPLOAD",
  mixedCurrencies: "MIXED_CURRENCIES",
} as const;
export type ReadingFailure = (typeof READING_FAILURE)[keyof typeof READING_FAILURE];

/** What failed: the rule (`code`) and, for an amount, which one (`label`) with the figure read and the one it should be, in cents. Amounts only — never a name or an identifier. */
export interface ReadingFinding {
  code: ReadingFailure;
  label: AmountLabel | null;
  found: number | null;
  expected: number | null;
}
export type AmountLabel = "subtotal" | "total" | "tax";
const failed = (
  code: ReadingFailure,
  label: AmountLabel | null = null,
  found: number | null = null,
  expected: number | null = null,
): ReadingFinding => ({ code, label, found, expected });

/** The failure a recorded decision names; an unknown code (an older record) reads as a reading that was not trusted. */
const failureOf = (code: string | null): ReadingFailure =>
  Object.values(READING_FAILURE).find((f) => f === code) ?? READING_FAILURE.lowConfidence;

const AMOUNT = /(?<![\d.,])\d{1,3}(?:[\s,]\d{3})*[.,]\d{2}(?![\d%]|\s*%)/;
const LABEL_TAX = "tax";
const LABEL = {
  subtotal: /sub-?total|sous-?total/i,
  total: /\btotal\b|montant d[ûu]/i,
  tax: /\b(?:tps|tvq|gst|qst|hst|pst|tvh|tax(?:e|es)?|vat)\b/i,
};
const cents = (raw: string): number => {
  const digits = raw.replace(/[\s,.]/g, "");
  return Number.parseInt(digits, 10);
};

/** The amount a label stands for: the first figure on its own line, else on the next non-empty line (a column read apart). */
function valueOf(lines: readonly string[], at: number): number | null {
  for (const line of [lines[at], lines.slice(at + 1).find((l) => l.trim() !== "")]) {
    const found = line?.match(AMOUNT)?.[0];
    if (found) {
      return cents(found);
    }
  }
  return null;
}

interface Labelled {
  kind: keyof typeof LABEL;
  value: number | null;
  /** The percentage the label states (« QST (9.975%) »), when it does. */
  rate: number | null;
}

const TAX_LABEL_AT = /(?=\b(?:tps|tvq|gst|qst|hst|pst|tvh)\b)/i;

/** A line that carries several tax labels (« TPS 5 % : 50,00 $ TVQ 9,975 % : 99,75 $ ») is one row per tax. */
const rowsOfLine = (line: string): string[] =>
  (line.match(new RegExp(TAX_LABEL_AT.source, "gi"))?.length ?? 0) > 1
    ? line.split(TAX_LABEL_AT).filter((part) => part.trim() !== "")
    : [line];

function labelled(text: string): Labelled[] {
  const lines = text.split("\n").flatMap(rowsOfLine);
  const out: Labelled[] = [];
  lines.forEach((line, at) => {
    const kind = (Object.keys(LABEL) as (keyof typeof LABEL)[]).find((k) => LABEL[k].test(line));
    // « Total » inside « Subtotal » is the subtotal; a long sentence that merely says « tax » is prose, not a figure line.
    if (kind && line.trim().length <= 60) {
      const pct = line.match(/(\d[\d.,]{0,8}) ?%/)?.[1];
      out.push({ kind, value: valueOf(lines, at), rate: pct ? Number(pct.replace(",", ".")) : null });
    }
  });
  return out;
}

/** The figure a tax label's rate gives on the subtotal, to the cent (rate in thousandths of a percent, so no float). */
const taxByRate = (row: Labelled, subtotal: number): number =>
  Math.round((subtotal * Math.round(row.rate! * 1000)) / 100_000);

/** A tax whose label states a rate: its figure is that rate of the subtotal to the cent. */
function taxOffItsRate(row: Labelled, subtotal: number): boolean {
  if (row.kind !== LABEL_TAX || row.rate === null || row.value === null) {
    return false;
  }
  const scale = 100_000;
  return Math.abs(subtotal * Math.round(row.rate * 1000) - row.value * scale) > scale;
}

function arithmeticFinding(text: string): ReadingFinding | null {
  const rows = labelled(text);
  if (rows.length === 0) {
    return null;
  }
  const lost = rows.find((r) => r.value === null);
  if (lost) {
    return failed(READING_FAILURE.amountsMissing, lost.kind);
  }
  const one = (kind: Labelled["kind"]) => rows.filter((r) => r.kind === kind).map((r) => r.value as number);
  const [subtotal] = one("subtotal");
  const total = one("total").at(-1);
  if (subtotal === undefined || total === undefined) {
    return null;
  }
  const off = rows.find((r) => taxOffItsRate(r, subtotal));
  if (off) {
    return failed(READING_FAILURE.taxNotRateOfBase, LABEL_TAX, off.value, taxByRate(off, subtotal));
  }
  const sum = subtotal + one("tax").reduce((a, b) => a + b, 0);
  return Math.abs(sum - total) > 1 ? failed(READING_FAILURE.totalsDoNotAdd, "total", total, sum) : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ISO_DAY = /(\d{4})-(\d{2})-(\d{2})/;
const WORD_DAY = /([A-Za-z]{3})[a-z]{0,6}\.? (\d{1,2}),? (\d{4})/;
const DUE = /\b(?:due|[ée]ch[ée]ance)\b/i;
const ISSUED = /\b(?:date|issued?|[ée]mis|[ée]mission|paid)\b/i;
const sortable = (y: string, m: number, d: string): number => Number(y) * 10000 + m * 100 + Number(d);

/** A day written `2026-11-14` or `Nov 14, 2026`, as a sortable number; null when the line carries none. */
function dayOf(line: string): number | null {
  const iso = ISO_DAY.exec(line);
  if (iso) {
    return sortable(iso[1]!, Number(iso[2]), iso[3]!);
  }
  const word = WORD_DAY.exec(line);
  const month = word ? MONTHS.indexOf(word[1]!.toLowerCase()) : -1;
  return word && month >= 0 ? sortable(word[3]!, month + 1, word[2]!) : null;
}

function firstDay(lines: readonly string[]): number | null {
  return lines.map(dayOf).find((d) => d !== null) ?? null;
}

/** The day (the caller's day in the law's time zone, `YYYY-MM-DD`) the upload is made, as a sortable number; null when none was given. */
const dayNumber = (iso: string | undefined): number | null => {
  const m = iso ? ISO_DAY.exec(iso) : null;
  return m ? sortable(m[1]!, Number(m[2]), m[3]!) : null;
};

function issuedAfter(text: string, today: string | undefined): boolean {
  const upload = dayNumber(today);
  const issued = firstDay(text.split("\n").filter((l) => ISSUED.test(l) && !DUE.test(l)));
  return upload !== null && issued !== null && issued > upload;
}

function dueBeforeIssue(text: string): boolean {
  const lines = text.split("\n");
  const issued = firstDay(lines.filter((l) => ISSUED.test(l) && !DUE.test(l)));
  const due = firstDay(lines.filter((l) => DUE.test(l)));
  return issued !== null && due !== null && due < issued;
}

/** More than one currency named on the page: an amount of another currency is not added to these. */
function mixedCurrencies(text: string): boolean {
  const named = new Set(text.match(/\b(?:USD|CAD|EUR|GBP)\b/g));
  return named.size > 1;
}

/**
 * Why the text of this document cannot be trusted for a check, or null when it can (or when it is a text layer, which is not
 * second-guessed). `today` is the upload day (`YYYY-MM-DD`), given by the caller: the check reads no clock.
 */
export function readingFinding(
  doc: { text: string; source: TextSource | null | undefined; mimeType: string; today?: string },
  rules: OcrRules,
): ReadingFinding | null {
  const fromImage = doc.source != null;
  if (!fromImage && formatOfMime(doc.mimeType) !== "pdf") {
    return null;
  }
  if (!fromImage && doc.text.trim().length > rules.minChars) {
    return null;
  }
  const recorded = doc.source?.reading;
  if (recorded?.verdict === "refused") {
    // The decision taken when the page was read stands: it is never lifted by reading the text again.
    return failed(failureOf(recorded.reason), recorded.label, recorded.found, recorded.expected);
  }
  if (doc.text.replace(/\s/g, "").length < rules.minChars) {
    return failed(READING_FAILURE.tooLittle);
  }
  if (doc.source?.kind === TEXT_SOURCE.ocr && doc.source.lowConfidence) {
    return failed(READING_FAILURE.lowConfidence);
  }
  if (!fromImage) {
    return null;
  }
  const dated = [
    [dueBeforeIssue(doc.text), READING_FAILURE.dueBeforeIssue],
    [issuedAfter(doc.text, doc.today), READING_FAILURE.issuedAfterUpload],
    [mixedCurrencies(doc.text), READING_FAILURE.mixedCurrencies],
  ] as const;
  const hit = dated.find(([yes]) => yes);
  return arithmeticFinding(doc.text) ?? (hit ? failed(hit[1]) : null);
}

/** The code of the failed check alone (what the analysis gate needs). */
export const readingProblem = (...args: Parameters<typeof readingFinding>): ReadingFailure | null =>
  readingFinding(...args)?.code ?? null;
