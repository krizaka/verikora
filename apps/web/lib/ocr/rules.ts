import type { KindReadingRules, OcrRules } from "./port";

const TAX_NAMES = "tps|tvq|gst|qst|hst|pst|tvh";
/** A GST (123456789 RT0001) or QST (1234567890 TQ0001) registration number. */
const REGISTRATION_NUMBER = String.raw`\d{9}\s?RT\s?\d{4}|\d{10}\s?TQ\s?\d{4}`;
/** The label that introduces one when it stands before the tax name: « No TPS », « numéro de TVQ », « # GST ». */
const REGISTRATION_LABEL = String.raw`\b(?:no|n°|num[ée]ro|number|#)\.?\s*(?:de\s+)?(?:${TAX_NAMES})\b`;

/** Amounts of a receipt or an invoice: the French and English labels, and one cent of drift (the rounding of a tax line). */
const MONEY_DOCUMENT: KindReadingRules = {
  amounts: {
    toleranceCents: 1,
    labels: {
      subtotal: /sub-?total|sous-?total/i,
      total: /\btotal\b|montant d[ûu]/i,
      tax: new RegExp(String.raw`\b(?:${TAX_NAMES}|tax(?:e|es)?|vat)\b`, "i"),
    },
    rowStart: new RegExp(String.raw`(?=\b(?:${TAX_NAMES})\b)`, "gi"),
    notAnAmount: new RegExp(`${REGISTRATION_NUMBER}|${REGISTRATION_LABEL}`, "i"),
    // One number, or the GST and the QST ones side by side, alone on their line.
    registration: new RegExp(String.raw`^\s*(?:${REGISTRATION_NUMBER})(?:\s+(?:${REGISTRATION_NUMBER}))?\s*$`, "i"),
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
