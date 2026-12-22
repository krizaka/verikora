import { formatNumber } from "@krizaka/intl/number";
import { READING_VERDICT, type ReadingDecision } from "@verikora/core";

import { READING_FAILURE } from "./ocr/reading-check";

type Say = (key: string, vars?: Record<string, string | number>) => string;

/** An amount read from a page, in cents, in the locale's own number format, two decimals (the page's currency is not always known: no symbol). */
const amount = (cents: number | null, locale: string): string => {
  if (cents === null) {
    return "";
  }
  const digits = String(cents).padStart(3, "0");
  return formatNumber(Number(`${digits.slice(0, -2)}.${digits.slice(-2)}`), {
    locale,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

/** The failed check of a refused reading, in words: which rule, which amount, the figure read and the one it should be. */
export function readingRefusalLine(decision: ReadingDecision | undefined, say: Say, locale: string): string | null {
  if (decision?.verdict !== READING_VERDICT.refused || !decision.reason) {
    return null;
  }
  const label = decision.label ? say(`document.readingLabels.${decision.label}`) : "";
  // A code the catalogue does not know (an older record) reads as a reading the engine was not sure of, never as a missing key.
  const known = Object.values<string>(READING_FAILURE).includes(decision.reason);
  const check = say(`document.readingChecks.${known ? decision.reason : READING_FAILURE.lowConfidence}`, {
    label,
    found: amount(decision.found, locale),
    expected: amount(decision.expected, locale),
  });
  return say("document.readingRefused", { check });
}
