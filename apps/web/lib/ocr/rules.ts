import type { KindReadingRules, OcrRules } from "./port";

/** Amounts of a receipt or an invoice: the French and English labels, and one cent of drift (the rounding of a tax line). */
const MONEY_DOCUMENT: KindReadingRules = {
  amounts: {
    toleranceCents: 1,
    labels: {
      subtotal: /sub-?total|sous-?total/i,
      total: /\btotal\b|montant d[ûu]/i,
      tax: /\b(?:tps|tvq|gst|qst|hst|pst|tvh|tax(?:e|es)?|vat)\b/i,
    },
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
  unnamedKind: MONEY_DOCUMENT,
};
