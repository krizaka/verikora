import { expect } from "vitest";

/** Text a model could write into a report: a markdown link, a markdown image and two HTML tags (krizaka-internal#4997). */
export const HOSTILE_TEXT =
  "Voir [le site](https://evil.example/x) ![pixel](https://evil.example/p.png) <b>gras</b> <img src=x>";

/** The page shows `HOSTILE_TEXT` as written: no link, no image, no markup, the characters themselves. */
export function expectShownAsText(html: string) {
  expect(html).not.toContain('href="https://evil.example');
  expect(html).not.toContain('src="https://evil.example');
  expect(html).not.toContain("<b>gras</b>");
  expect(html).not.toContain("<img src=x");
  expect(html).toContain("[le site](https://evil.example/x)");
  expect(html).toContain("![pixel](https://evil.example/p.png)");
  expect(html).toContain("&lt;b&gt;gras&lt;/b&gt;");
}
