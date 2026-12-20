import { describe, expect, it } from "vitest";

import { fixture, type FixtureLine } from "../forensics-fixture";
import { examinePdf } from "./forensics";

const stub = (lastFont: string) =>
  fixture([
    ["F1", 72, 700, 10, "Gross"],
    ["F2", 300, 700, 10, "2400.00"],
    ["F2", 300, 680, 10, "512.40"],
    ["F2", 300, 660, 10, "100.00"],
    [lastFont, 300, 640, 10, "1887.60"],
  ]);

describe("examinePdf (the isolated worker feeds the forensics)", () => {
  it("reports an amount retyped in another face as unusual, with its box, and gives no score", async () => {
    const report = await examinePdf(stub("F1"), "payroll");
    expect(report).not.toHaveProperty("tamperScore");
    expect(report.anomalies).toHaveLength(1);
    expect(report.anomalies[0]).toMatchObject({
      kind: "font-mismatch",
      level: "unusual",
      page: 1,
      bbox: { x: 300, y: 640 },
    });
  });

  it("finds nothing on a stub whose amounts share one face", async () => {
    expect((await examinePdf(stub("F2"), "payroll")).anomalies).toEqual([]);
  });
});

const layer = (id: string, report: Awaited<ReturnType<typeof examinePdf>>) =>
  report.signals.filter((s) => s.signalId === id);

describe("PDF-LAYER-001 (read by the isolated worker)", () => {
  const masked = (over: boolean): FixtureLine[] => [
    ["F1", 100, 700, 10, "Gross"],
    ["F2", 140, 700, 10, "2400.00"],
    "1 g 90 690 150 30 re f 0 g",
    ...(over ? ([["F2", 100, 700, 10, "9400.00"]] as FixtureLine[]) : []),
  ];

  it("reports text drawn over a mask that covers other text, with its box and field, and no value", async () => {
    const found = layer("PDF-LAYER-001", await examinePdf(fixture(masked(true)), "payroll"));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ variant: "mask", level: "inhabituel", evidence: { page: 1, field: "amount" } });
    expect(found[0]?.evidence?.box?.[0]).toBeCloseTo(100, 0);
    expect(JSON.stringify(found)).not.toMatch(/9400|2400/);
  });

  it("gives nothing for its clean twin: the same rectangle with nothing drawn over it", async () => {
    expect(layer("PDF-LAYER-001", await examinePdf(fixture(masked(false)), "payroll"))).toEqual([]);
  });

  it("reports a Stamp over a figure as an annotation, and nothing for a Link", async () => {
    const lines: FixtureLine[] = [["F2", 140, 700, 10, "2400.00"]];
    const stamp = layer(
      "PDF-LAYER-001",
      await examinePdf(fixture(lines, [{ subtype: "Stamp", rect: [130, 695, 200, 715] }])),
    );
    expect(stamp[0]).toMatchObject({
      variant: "annotation",
      level: "observé",
      evidence: { box: [130, 695, 200, 715] },
    });
    expect(
      layer("PDF-LAYER-001", await examinePdf(fixture(lines, [{ subtype: "Link", rect: [130, 695, 200, 715] }]))),
    ).toEqual([]);
  });
});

describe("PDF-FONT-002 (read by the isolated worker)", () => {
  const figure = (middle: string): FixtureLine[] => [
    ["F1", 300, 700, 10, "2"],
    [middle, 305.6, 700, 10, "400"],
    ["F1", 323.6, 700, 10, ".00"],
  ];

  it("reports a glyph run in another face inside a figure, with its box", async () => {
    const found = layer("PDF-FONT-002", await examinePdf(fixture(figure("F2")), "payroll"));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ variant: "face", level: "inhabituel", evidence: { page: 1, field: "amount" } });
    expect(found[0]?.evidence?.box?.[0]).toBeCloseTo(305.6, 0);
  });

  it("gives nothing for its clean twin: the figure in one face", async () => {
    expect(layer("PDF-FONT-002", await examinePdf(fixture(figure("F1")), "payroll"))).toEqual([]);
  });
});
