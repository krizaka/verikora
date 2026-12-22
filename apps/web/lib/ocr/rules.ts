import type { KindReadingRules, OcrRules } from "./port";

const TAX_NAMES = "tps|tvq|gst|qst|hst|pst|tvh";

/** Amounts of a receipt or an invoice: the French and English labels, and one cent of drift (the rounding of a tax line). */
const MONEY_DOCUMENT: KindReadingRules = {
  amounts: {
    toleranceCents: 1,
    labels: {
      subtotal: /sub-?total|sous-?total/i,
      total: /\btotal\b|montant d[ûu]/i,
      tax: new RegExp(`\\b(?:${TAX_NAMES}|tax(?:e|es)?|vat)\\b`, "i"),
    },
    rowStart: new RegExp(`(?=\\b(?:${TAX_NAMES})\\b)`, "gi"),
    // A GST (\d{9}RT\d{4}) or QST (\d{10}TQ\d{4}) registration number, or the « No TPS » label that introduces one.
    notAnAmount: new RegExp(
      `\\d{9}\\s?RT\\s?\\d{4}|\\d{10}\\s?TQ\\s?\\d{4}|\\b(?:no|n°|num[ée]ro|number|#)\\.?\\s*(?:de\\s+)?(?:${TAX_NAMES})\\b`,
      "i",
    ),
  },
  dates: true,
  oneCurrency: true,
};

/** Verikora's OCR rules — data. French first: the documents are Québec's. A lease or a contract has no arithmetic to check. */
export const VERIKORA_OCR_RULES: OcrRules = {
  languages: ["fra", "eng"],
  minConfidence: 70,
  minChars: 40,
  kinds: { invoice: MONEY_DOCUMENT },
};
