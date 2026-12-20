import type { ReadingDecision } from "@verikora/core";

import { READING_FAILURE } from "./ocr/reading-check";

type Say = (key: string, vars?: Record<string, string | number>) => string;

/** An amount read from a page, in cents, as plain digits for the locale (the page's currency is not always known: no symbol). Text only, no money math. */
const amount = (cents: number | null, separator: string): string => {
  if (cents === null) {
    return "";
  }
  const digits = String(cents).padStart(3, "0");
  return `${digits.slice(0, -2)}${separator}${digits.slice(-2)}`;
};

/** The failed check of a refused reading, in words: which rule, which amount, the figure read and the one it should be. */
export function readingRefusalLine(decision: ReadingDecision | undefined, say: Say): string | null {
  if (decision?.verdict !== "refused" || !decision.reason) {
    return null;
  }
  const separator = say("document.decimalSeparator");
  const label = decision.label ? say(`document.readingLabels.${decision.label}`) : "";
  // A code the catalogue does not know (an older record) reads as a reading the engine was not sure of, never as a missing key.
  const known = Object.values<string>(READING_FAILURE).includes(decision.reason);
  const check = say(`document.readingChecks.${known ? decision.reason : READING_FAILURE.lowConfidence}`, {
    label,
    found: amount(decision.found, separator),
    expected: amount(decision.expected, separator),
  });
  return say("document.readingRefused", { check });
}
