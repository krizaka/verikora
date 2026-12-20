type TextLine = readonly [font: string, x: number, y: number, size: number, text: string];

/** A raw content operator between the lines, e.g. `1 g 90 690 150 30 re f` to fill a rectangle: the lines before it are drawn under it. */
export type FixtureLine = TextLine | string;

/** An annotation of the page: its subtype and its rectangle `[x0, y0, x1, y1]`. */
export interface FixtureAnnotation {
  subtype: string;
  rect: readonly [number, number, number, number];
}

const drawn = (line: FixtureLine): string =>
  typeof line === "string" ? line : `BT /${line[0]} ${line[3]} Tf ${line[1]} ${line[2]} Td (${line[4]}) Tj ET`;

/**
 * Test kit (krizaka-internal#6): a one-page PDF: each entry is a line `[font object, x, y, size, text]` or a raw operator,
 * fonts F1 Helvetica and F2 Courier; annotations are added to the page.
 */
export function fixture(lines: readonly FixtureLine[], annotations: readonly FixtureAnnotation[] = []): Uint8Array {
  const stream = lines.map(drawn).join("\n");
  const first = 7;
  const refs = annotations.map((_, i) => `${first + i} 0 R`).join(" ");
  const annots = annotations.length ? ` /Annots [${refs}]` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >>${annots} >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    ...annotations.map(
      (a) => `<< /Type /Annot /Subtype /${a.subtype} /Rect [${a.rect.join(" ")}] /Contents (x) /DA (/F1 10 Tf) >>`,
    ),
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const table = offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}
