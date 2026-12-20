import { describe, expect, it } from "vitest";

import {
  analyseMixedFigures,
  analyseTextLayers,
  analyseTextRuns,
  type PageMarks,
  type TextRun,
  withTextRuns,
} from "./forensics-text";
import type { FraudReport } from "./forensics";

const run = (text: string, font: string, y: number, x = 100, page = 1, size = 10): TextRun => ({
  page,
  text,
  font,
  size,
  x,
  y,
  width: text.length * 5,
  height: size,
});

/** A pay stub: labels in one face, every amount in another one the same way. */
const cleanStub = (): TextRun[] => [
  run("Gross", "Arial", 700),
  run("2 400,00", "Arial-Mono", 700, 300),
  run("Tax", "Arial", 680),
  run("512,40", "Arial-Mono", 680, 300),
  run("Net", "Arial", 660),
  run("1 887,60", "Arial-Mono", 660, 300),
  run("YTD", "Arial", 640),
  run("9 600,00", "Arial-Mono", 640, 300),
];

describe("analyseTextRuns", () => {
  it("finds nothing on a document whose amounts share one face", () => {
    expect(analyseTextRuns(cleanStub())).toEqual([]);
  });

  it("flags the one amount typeset in another font, with its page and box", () => {
    const runs = cleanStub();
    runs[5] = run("1 887,60", "Helvetica", 660, 300);
    const found = analyseTextRuns(runs);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "font-mismatch", page: 1, bbox: { x: 300, y: 660, width: 40, height: 10 } });
    expect(found[0]?.evidence).toContain("Helvetica");
    expect(found[0]?.evidence).toContain("Arial-Mono");
  });

  it("flags an amount whose size differs from its neighbours'", () => {
    const runs = cleanStub();
    runs[3] = run("512,40", "Arial-Mono", 680, 300, 1, 12);
    expect(analyseTextRuns(runs)).toHaveLength(1);
  });

  it("does not judge a page with too few amounts to have a norm", () => {
    const runs = [
      run("Gross", "Arial", 700),
      run("2 400,00", "Arial-Mono", 700, 300),
      run("7,00", "Helvetica", 680, 300),
    ];
    expect(analyseTextRuns(runs)).toEqual([]);
  });

  it("judges each page on its own", () => {
    const other = cleanStub().map((r) => ({ ...r, page: 2, font: r.font === "Arial-Mono" ? "Courier" : r.font }));
    expect(analyseTextRuns([...cleanStub(), ...other])).toEqual([]);
  });
});

describe("withTextRuns", () => {
  const base: FraudReport = { anomalies: [], revisions: 1, producer: null, signals: [] };
  it("adds the anomalies at the level `unusual`, with no score", () => {
    const runs = cleanStub();
    runs[5] = run("1 887,60", "Helvetica", 660, 300);
    const report = withTextRuns(base, runs);
    expect(report.anomalies).toHaveLength(1);
    expect(report.anomalies[0]?.level).toBe("unusual");
    expect(report).not.toHaveProperty("tamperScore");
  });
  it("leaves a clean report as it was", () => {
    expect(withTextRuns(base, cleanStub())).toEqual(base);
  });
});

describe("PDF-LAYER-001: text over a mask", () => {
  // The fill covers 90..210 x 690..720; two runs were drawn before it (`after: 2`), one after.
  const fill = { page: 1, box: [90, 690, 210, 720] as [number, number, number, number], after: 2 };
  const under = [run("Gross", "Arial", 700, 95), run("2400.00", "Arial", 700, 140)];

  it("reports text drawn over a filled rectangle that covers other text, with the box of the drawn text and its field", () => {
    const [s, ...rest] = analyseTextLayers([...under, run("9400.00", "Arial", 700, 100)], {
      fills: [fill],
      annotations: [],
    });
    expect(rest).toEqual([]);
    expect(s).toMatchObject({
      signalId: "PDF-LAYER-001",
      variant: "mask",
      level: "inhabituel",
      family: "layout",
      evidence: { page: 1, box: [100, 700, 135, 710], field: "amount" },
    });
    expect(JSON.stringify(s)).not.toMatch(/9400|2400/);
  });

  it("gives nothing for a rectangle that covers no earlier text (a cell shading), nor for a rectangle with nothing drawn over it", () => {
    expect(
      analyseTextLayers([run("9400.00", "Arial", 700, 100)], { fills: [{ ...fill, after: 0 }], annotations: [] }),
    ).toEqual([]);
    expect(analyseTextLayers(under, { fills: [{ ...fill, after: 2 }], annotations: [] })).toEqual([]);
  });

  it("reports a FreeText or Stamp annotation over a figure as an annotation, observed, and nothing for a Link", () => {
    const runs = [run("2400.00", "Arial", 700, 140)];
    const marks = (subtype: string): PageMarks => ({
      fills: [],
      annotations: [{ page: 1, subtype, box: [130, 695, 200, 715] }],
    });
    expect(analyseTextLayers(runs, marks("Stamp"))[0]).toMatchObject({
      variant: "annotation",
      level: "observé",
      evidence: { page: 1, box: [130, 695, 200, 715], field: "amount" },
    });
    expect(analyseTextLayers(runs, marks("FreeText"))).toHaveLength(1);
    expect(analyseTextLayers(runs, marks("Link"))).toEqual([]);
  });
});

describe("PDF-FONT-002: mixed fonts inside a figure", () => {
  // "2 400" then ".00" drawn as separate glyph runs side by side: a figure in three pieces.
  const figure = (middleFont: string, size = 10) => [
    run("2", "ABCDEF+Arial", 700, 300),
    run("400", middleFont, 700, 305, 1, size),
    run(".00", "ABCDEF+Arial", 700, 320),
  ];

  it("reports a glyph run in another face than its neighbours, with its box, and no value", () => {
    const [s, ...rest] = analyseMixedFigures(figure("ABCDEF+Courier"));
    expect(rest).toEqual([]);
    expect(s).toMatchObject({
      signalId: "PDF-FONT-002",
      variant: "face",
      level: "inhabituel",
      evidence: { page: 1, box: [305, 700, 320, 710], field: "amount" },
    });
    expect(JSON.stringify(s)).not.toMatch(/400/);
  });

  it("tells a different subset of the same face, and a different size", () => {
    expect(analyseMixedFigures(figure("GHIJKL+Arial"))[0]?.variant).toBe("subset");
    expect(analyseMixedFigures(figure("ABCDEF+Arial", 12))[0]?.variant).toBe("size");
  });

  it("gives nothing for a figure set in one face, a lone amount, or words", () => {
    expect(analyseMixedFigures(figure("ABCDEF+Arial"))).toEqual([]);
    expect(analyseMixedFigures([run("2400.00", "Arial", 700)])).toEqual([]);
    expect(
      analyseMixedFigures([run("Net", "Arial", 700), run("pay", "Courier", 700, 120), run("slip", "Arial", 700, 140)]),
    ).toEqual([]);
  });
});
