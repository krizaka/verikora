import { describe, expect, it } from "vitest";

import type { TextSource } from "./port";
import { READING_FAILURE, readingFinding, readingProblem } from "./reading-check";
import { VERIKORA_OCR_RULES } from "./rules";

const ocr = (lowConfidence = false): TextSource => ({
  kind: "ocr",
  engine: "tesseract",
  confidence: 80,
  photos: 1,
  lowConfidence,
  origin: null,
});
const check = (
  text: string,
  source: TextSource | null,
  mimeType = "application/pdf",
  kind: string | null = "invoice",
) => readingProblem({ text, source, mimeType, kind }, VERIKORA_OCR_RULES);

const RECEIPT = [
  "Runway AI receipt",
  "Date paid: Nov 14, 2026",
  "Subtotal $50.00",
  "QST (9.975%) $4.99",
  "GST (5%) $2.50",
  "Total $57.49 USD",
].join("\n");

describe("the reading check of a document read from an image", () => {
  it("trusts a reading whose amounts add up, the same for any capture", () => {
    expect(check(RECEIPT, ocr())).toBeNull();
  });

  it("refuses a reading Tesseract itself flagged", () => {
    expect(check(RECEIPT, ocr(true))).toBe(READING_FAILURE.lowConfidence);
  });

  it("refuses a page whose amounts column was lost: labels with no figure (the photo of the screen)", () => {
    const lost =
      "Runway AI receipt\nDate paid: Nov 14, 2026\nSubtotal\nQST (9.975%)\nGST (5%)\nTotal USD\nThank you for your business";
    expect(check(lost, ocr())).toBe(READING_FAILURE.amountsMissing);
  });

  it("refuses amounts that do not add up, and never corrects one", () => {
    expect(check(RECEIPT.replace("$57.49", "$51.49"), ocr())).toBe(READING_FAILURE.totalsDoNotAdd);
  });

  it("refuses an image-only PDF whose stray text is a few characters", () => {
    expect(check("Page 1", null)).toBe(READING_FAILURE.tooLittle);
    expect(check("   ", ocr())).toBe(READING_FAILURE.tooLittle);
  });

  it("does not second-guess a text layer or a text file", () => {
    expect(check(`${RECEIPT.replace("$57.49", "$51.49")}`, null)).toBeNull();
    expect(check("Bail", null, "text/plain")).toBeNull();
  });

  it("refuses a tax that is not its stated rate of the subtotal, even when the total was read to match", () => {
    const wrong = RECEIPT.replace("$4.99", "$9.99").replace("$57.49", "$62.49");
    expect(check(wrong, ocr())).toBe(READING_FAILURE.taxNotRateOfBase);
  });

  it("holds a tax to its rate within the kind's tolerance (data): 1.25 cents off is refused at one cent, trusted at two", () => {
    // $50.00 × 9.975 % = $4.9875: a QST read as $5.00 is 1.25 cents off its rate; the total ($57.50) adds up to the cent.
    const offByMoreThanACent = RECEIPT.replace("$4.99", "$5.00").replace("$57.49", "$57.50");
    const invoice = VERIKORA_OCR_RULES.kinds.invoice!;
    const twoCents = {
      ...VERIKORA_OCR_RULES,
      kinds: { invoice: { ...invoice, amounts: { ...invoice.amounts!, toleranceCents: 2 } } },
    };
    expect(check(offByMoreThanACent, ocr())).toBe(READING_FAILURE.taxNotRateOfBase);
    expect(
      readingProblem(
        { text: offByMoreThanACent, source: ocr(), mimeType: "application/pdf", kind: "invoice" },
        twoCents,
      ),
    ).toBeNull();
  });

  it("reads two taxes written on one line (« TPS 5 % : 50,00 $ TVQ 9,975 % : 99,75 $ ») and trusts amounts that add up", () => {
    const invoice =
      "Sous-total : 1 000,00 $\nTPS 5 % : 50,00 $ TVQ 9,975 % : 99,75 $\nTotal : 1 149,75 $ and more words";
    expect(check(invoice, ocr())).toBeNull();
    expect(check(invoice.replace("1 149,75", "1 100,00"), ocr())).toBe(READING_FAILURE.totalsDoNotAdd);
  });

  it("refuses a due date before the issue date", () => {
    expect(check(`${RECEIPT}\nDue date: Oct 01, 2026`, ocr())).toBe(READING_FAILURE.dueBeforeIssue);
    expect(check(`${RECEIPT}\nDue date: Dec 01, 2026`, ocr())).toBeNull();
  });

  it("refuses a page that names two currencies", () => {
    expect(check(`${RECEIPT}\nPaid in CAD`, ocr())).toBe(READING_FAILURE.mixedCurrencies);
  });
});

describe("the finding names the failed check: which amount, which rule (the review list shows it)", () => {
  const finding = (text: string, today?: string) =>
    readingFinding({ text, source: ocr(), mimeType: "application/pdf", today, kind: "invoice" }, VERIKORA_OCR_RULES);

  it("names the total and both figures, in cents, when the amounts do not add up", () => {
    expect(finding(RECEIPT.replace("$57.49", "$51.49"))).toEqual({
      code: READING_FAILURE.totalsDoNotAdd,
      label: "total",
      found: 5149,
      expected: 5749,
    });
  });

  it("names the tax and the figure its rate gives, rounded to the cent", () => {
    const wrong = RECEIPT.replace("$4.99", "$9.99").replace("$57.49", "$62.49");
    expect(finding(wrong)).toEqual({ code: READING_FAILURE.taxNotRateOfBase, label: "tax", found: 999, expected: 499 });
  });

  it("names the first label whose amount was lost", () => {
    expect(finding("Receipt of the month of November\nSubtotal\nQST (9.975%)\nGST (5%)\nTotal USD")).toEqual({
      code: READING_FAILURE.amountsMissing,
      label: "subtotal",
      found: null,
      expected: null,
    });
  });

  it("refuses an issue date after the day of the upload, and trusts it on the day itself", () => {
    expect(finding(RECEIPT, "2026-11-13")?.code).toBe(READING_FAILURE.issuedAfterUpload);
    expect(finding(RECEIPT, "2026-11-14")).toBeNull();
  });

  it("has no finding for a reading that passes", () => {
    expect(finding(RECEIPT)).toBeNull();
  });
});

describe("the check follows the kind of the document (the labels, the tolerance and the fields are data per kind)", () => {
  const LEASE = [
    "Bail de logement entre le locateur et le locataire",
    "Loyer mensuel : 1 000,00 $ payable le premier du mois",
    "Taxes",
    "Le locataire garde le logement propre.",
  ].join("\n");
  const LOST_RECEIPT =
    "Runway AI receipt\nDate paid: Nov 14, 2026\nSubtotal\nQST (9.975%)\nGST (5%)\nTotal USD\nThank you for your business";

  it("does not refuse a lease for its amounts: a short « Taxes » line with no figure beside it", () => {
    expect(check(LEASE, ocr(), "application/pdf", "lease")).toBeNull();
  });

  it("still refuses a receipt (an invoice) whose amounts were lost, and the same text as a lease is not", () => {
    expect(check(LOST_RECEIPT, ocr(), "application/pdf", "invoice")).toBe(READING_FAILURE.amountsMissing);
    expect(check(LOST_RECEIPT, ocr(), "application/pdf", "lease")).toBeNull();
  });

  it("holds an unknown kind, and a document naming no kind, to the general checks only", () => {
    expect(check(LOST_RECEIPT, ocr(), "application/pdf", "hologram")).toBeNull();
    expect(check(LOST_RECEIPT, ocr(), "application/pdf", null)).toBeNull();
    expect(check(LEASE, ocr(), "application/pdf", null)).toBeNull();
    expect(check(LOST_RECEIPT, ocr(true), "application/pdf", null)).toBe(READING_FAILURE.lowConfidence);
    expect(check(LOST_RECEIPT, ocr(true), "application/pdf", "hologram")).toBe(READING_FAILURE.lowConfidence);
    expect(check("Page 1", ocr(), "application/pdf", "hologram")).toBe(READING_FAILURE.tooLittle);
  });

  it("refuses an issue date written but unreadable as a day, only for the kind whose data names it", () => {
    const misread = RECEIPT.replace("Nov 14, 2026", "2026-13-45");
    expect(check(misread, ocr(), "application/pdf", "invoice")).toBe(READING_FAILURE.dateUnreadable);
    expect(check(misread, ocr(), "application/pdf", "lease")).toBeNull();
    expect(check(RECEIPT.replace("Nov 14, 2026", "Nvo 14, 2026"), ocr())).toBe(READING_FAILURE.dateUnreadable);
  });
});

describe("a Québec invoice carries its tax registration numbers: they are not amounts", () => {
  const QC_INVOICE = (registrations: string[]) =>
    [
      "Facture de la Boulangerie Démo inc.",
      "Date : 2026-11-14",
      "Sous-total 1 000,00",
      "TPS 5 % 50,00",
      "TVQ 9,975 % 99,75",
      ...registrations,
      "Total 1 149,75",
    ].join("\n");
  const ONE_LINE = ["No TPS : 123456789 RT0001", "No TVQ : 1234567890 TQ0001"];
  const TWO_LINES = ["No TPS :", "123456789 RT0001", "No TVQ :", "1234567890 TQ0001"];

  it("trusts a correct invoice whose registration numbers are on one line each, or on two", () => {
    expect(check(QC_INVOICE(ONE_LINE), ocr())).toBeNull();
    expect(check(QC_INVOICE(TWO_LINES), ocr())).toBeNull();
  });

  it("still refuses the same invoice when the TPS amount was lost", () => {
    const lost = QC_INVOICE(ONE_LINE).replace("TPS 5 % 50,00\nTVQ 9,975 % 99,75", "TVQ 9,975 % 99,75\nTPS 5 %");
    expect(check(lost, ocr())).toBe(READING_FAILURE.amountsMissing);
  });

  // The other forms a Canadian or Québec invoice prints: two tax names on one registration line, or the label above its number.
  const TWO_TAXES_ON_ONE_LINE = [
    "GST/HST No. 123456789 RT0001",
    "GST/HST # 123456789RT0001",
    "TPS/TVQ : 123456789RT0001 1234567890TQ0001",
    "TPS/TVH no : 123456789 RT0001",
  ];
  const LABEL_ABOVE_ITS_NUMBER = [
    ["TPS :", "123456789 RT0001"],
    ["No d'inscription TPS :", "123456789 RT0001"],
    ["TPS # :", "123456789 RT0001"],
  ];

  it.each(TWO_TAXES_ON_ONE_LINE)("trusts a correct invoice whose registration line names two taxes: « %s »", (line) => {
    expect(check(QC_INVOICE([line]), ocr())).toBeNull();
  });

  it.each(LABEL_ABOVE_ITS_NUMBER)(
    "trusts a correct invoice whose registration label stands above its number: « %s » then « %s »",
    (label, number) => {
      expect(check(QC_INVOICE([label, number]), ocr())).toBeNull();
    },
  );

  it("still refuses the invoice whose TPS amount was lost, whatever form its registration takes", () => {
    const forms = [...TWO_TAXES_ON_ONE_LINE.map((line) => [line]), ...LABEL_ABOVE_ITS_NUMBER];
    for (const registrations of forms) {
      const lost = QC_INVOICE(registrations).replace("TPS 5 % 50,00\nTVQ 9,975 % 99,75", "TVQ 9,975 % 99,75\nTPS 5 %");
      expect(check(lost, ocr()), registrations.join(" / ")).toBe(READING_FAILURE.amountsMissing);
    }
  });

  it("splits a line of several taxes on the kind's own tax labels (one source, in the data)", () => {
    const rules = VERIKORA_OCR_RULES.kinds.invoice!.amounts!;
    const vatRules = {
      ...VERIKORA_OCR_RULES,
      kinds: {
        quote: {
          ...VERIKORA_OCR_RULES.kinds.invoice!,
          amounts: { ...rules, rowStart: /(?=\b(?:vat)\b)/gi, labels: { ...rules.labels, tax: /\bvat\b/i } },
        },
      },
    };
    const text = "Quote for the Demo shop\nSubtotal 100,00\nVAT 10 % 10,00 VAT 5 % 5,00\nTotal 115,00";
    expect(readingProblem({ text, source: ocr(), mimeType: "application/pdf", kind: "quote" }, vatRules)).toBeNull();
  });
});
