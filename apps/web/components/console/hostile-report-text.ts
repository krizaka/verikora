/** Text a model could write into a report: a markdown link, a markdown image and two HTML tags (krizaka-internal#4997). */
export const HOSTILE_TEXT =
  "Voir [le site](https://evil.example/x) ![pixel](https://evil.example/p.png) <b>gras</b> <img src=x>";

const MUST_BE_ABSENT = ['href="https://evil.example', 'src="https://evil.example', "<b>gras</b>", "<img src=x"];
const MUST_BE_PRESENT = [
  "[le site](https://evil.example/x)",
  "![pixel](https://evil.example/p.png)",
  "&lt;b&gt;gras&lt;/b&gt;",
];

/** What is wrong when a page does not show `HOSTILE_TEXT` as written (a link, an image or markup, or the characters gone); empty when right. */
export function hostileTextProblems(html: string): string[] {
  return [
    ...MUST_BE_ABSENT.filter((s) => html.includes(s)).map((s) => `rendered as markup: ${s}`),
    ...MUST_BE_PRESENT.filter((s) => !html.includes(s)).map((s) => `not shown as text: ${s}`),
  ];
}
