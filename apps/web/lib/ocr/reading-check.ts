import { formatOfMime, READING_VERDICT, TEXT_SOURCE } from "@verikora/core";

import type { AmountRules, KindReadingRules, OcrRules, ReadingDecision, TextSource } from "./port";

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
  dateUnreadable: "DATE_UNREADABLE",
} as const;
export type ReadingFailure = (typeof READING_FAILURE)[keyof typeof READING_FAILURE];

/** What failed: the rule (`code`) and, for an amount, which one (`label`) with the figure read and the one it should be, in cents. Amounts only — never a name or an identifier. */
export interface ReadingFinding {
  code: ReadingFailure;
  label: AmountLabel | null;
  found: number | null;
  expected: number | null;
}
export type AmountLabel = NonNullable<ReadingDecision["label"]>;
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
const cents = (raw: string): number => {
  const digits = raw.replace(/[\s,.]/g, "");
  return Number.parseInt(digits, 10);
};

const nextFilled = (lines: readonly string[], at: number): string | undefined =>
  lines.slice(at + 1).find((l) => l.trim() !== "");

/** The amount a label stands for: the first figure on its own line, else on the next non-empty line (a column read apart). */
function valueOf(lines: readonly string[], at: number): number | null {
  for (const line of [lines[at], nextFilled(lines, at)]) {
    const found = line?.match(AMOUNT)?.[0];
    if (found) {
      return cents(found);
    }
  }
  return null;
}

interface Labelled {
  kind: AmountLabel;
  value: number | null;
  /** The percentage the label states (« QST (9.975%) »), when it does. */
  rate: number | null;
}

/** A line that carries several tax labels (« TPS 5 % : 50,00 $ TVQ 9,975 % : 99,75 $ ») is one row per tax, cut where the kind's data says. */
const rowsOfLine = (line: string, rowStart: RegExp): string[] =>
  [...line.matchAll(rowStart)].length > 1 ? line.split(rowStart).filter((part) => part.trim() !== "") : [line];

/**
 * A line about a tax registration, never an amount: it names one (« GST/HST No. 123456789 RT0001 »), or it is a tax label with no
 * figure whose next line is the number alone (« TPS : » then « 123456789 RT0001 »). Judged on the whole line, before it is cut.
 */
function aboutRegistration(line: string, next: string | undefined, rules: AmountRules): boolean {
  if (rules.notAnAmount.test(line)) {
    return true;
  }
  return rules.labels.tax.test(line) && !AMOUNT.test(line) && next !== undefined && rules.registration.test(next);
}

interface Row {
  text: string;
  /** False for a registration line: kept whole, so a label above it never reads past it to another figure. */
  canHoldAmount: boolean;
}

/** The page's lines as rows, one per tax where a line carries several; a line about a registration stays whole. */
function rowsOf(text: string, rules: AmountRules): Row[] {
  const lines = text.split("\n");
  return lines.flatMap((line, at): Row[] =>
    aboutRegistration(line, nextFilled(lines, at), rules)
      ? [{ text: line, canHoldAmount: false }]
      : rowsOfLine(line, rules.rowStart).map((part) => ({ text: part, canHoldAmount: true })),
  );
}

function labelled(text: string, rules: AmountRules): Labelled[] {
  const rows = rowsOf(text, rules);
  const lines = rows.map((row) => row.text);
  const kinds = Object.keys(rules.labels) as AmountLabel[];
  return rows.flatMap(({ text: line, canHoldAmount }, at) => {
    const kind = kinds.find((k) => rules.labels[k].test(line));
    // « Total » inside « Subtotal » is the subtotal; a long sentence that merely says « tax » is prose, not a figure line.
    if (!canHoldAmount || !kind || line.trim().length > 60) {
      return [];
    }
    const pct = line.match(/(\d[\d.,]{0,8}) ?%/)?.[1];
    return [{ kind, value: valueOf(lines, at), rate: pct ? Number(pct.replace(",", ".")) : null }];
  });
}

/** The figure a tax label's rate gives on the subtotal, to the cent (rate in thousandths of a percent, so no float). */
const taxByRate = (row: Labelled, subtotal: number): number =>
  Math.round((subtotal * Math.round(row.rate! * 1000)) / 100_000);

/** A tax whose label states a rate: its figure is that rate of the subtotal, within the kind's tolerance (cents). */
function taxOffItsRate(row: Labelled, subtotal: number, toleranceCents: number): boolean {
  if (row.kind !== LABEL_TAX || row.rate === null || row.value === null) {
    return false;
  }
  const scale = 100_000;
  return Math.abs(subtotal * Math.round(row.rate * 1000) - row.value * scale) > toleranceCents * scale;
}

function arithmeticFinding(text: string, rules: AmountRules): ReadingFinding | null {
  const rows = labelled(text, rules);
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
  const off = rows.find((r) => taxOffItsRate(r, subtotal, rules.toleranceCents));
  if (off) {
    return failed(READING_FAILURE.taxNotRateOfBase, LABEL_TAX, off.value, taxByRate(off, subtotal));
  }
  const sum = subtotal + one("tax").reduce((a, b) => a + b, 0);
  return Math.abs(sum - total) > rules.toleranceCents
    ? failed(READING_FAILURE.totalsDoNotAdd, "total", total, sum)
    : null;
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
    return realDay(Number(iso[2]), Number(iso[3])) ? sortable(iso[1]!, Number(iso[2]), iso[3]!) : null;
  }
  const word = WORD_DAY.exec(line);
  const month = word ? MONTHS.indexOf(word[1]!.toLowerCase()) : -1;
  return word && month >= 0 && realDay(month + 1, Number(word[2])) ? sortable(word[3]!, month + 1, word[2]!) : null;
}

const realDay = (month: number, day: number): boolean => month >= 1 && month <= 12 && day >= 1 && day <= 31;

/** An issue or due date is written on the page (a day-shaped figure on a date label) but cannot be read as a day: a misread digit or month. */
function dateUnreadable(text: string): boolean {
  return text
    .split("\n")
    .some((l) => (ISSUED.test(l) || DUE.test(l)) && (ISO_DAY.test(l) || WORD_DAY.test(l)) && dayOf(l) === null);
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
  doc: { text: string; source: TextSource | null | undefined; mimeType: string; today?: string; kind?: string | null },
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
  if (recorded?.verdict === READING_VERDICT.refused) {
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
  return kindFinding(doc, doc.kind ? rules.kinds[doc.kind] : undefined);
}

/** The checks of a kind that has rules: its amounts add up, its dates read and agree, its amounts share one currency. */
function kindFinding(doc: { text: string; today?: string }, kind: KindReadingRules | undefined): ReadingFinding | null {
  if (!kind) {
    return null;
  }
  const dated = [
    [kind.dates && dueBeforeIssue(doc.text), READING_FAILURE.dueBeforeIssue],
    [kind.dates && issuedAfter(doc.text, doc.today), READING_FAILURE.issuedAfterUpload],
    [kind.dates && dateUnreadable(doc.text), READING_FAILURE.dateUnreadable],
    [kind.oneCurrency && mixedCurrencies(doc.text), READING_FAILURE.mixedCurrencies],
  ] as const;
  const hit = dated.find(([yes]) => yes);
  return (kind.amounts ? arithmeticFinding(doc.text, kind.amounts) : null) ?? (hit ? failed(hit[1]) : null);
}

/** The code of the failed check alone (what the analysis gate needs). */
export const readingProblem = (...args: Parameters<typeof readingFinding>): ReadingFailure | null =>
  readingFinding(...args)?.code ?? null;
