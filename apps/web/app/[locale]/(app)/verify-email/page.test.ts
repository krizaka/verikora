import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

vi.mock("@/components/console/OpenAccountForm", () => ({
  OpenAccountForm: ({ link }: { link: { token: string } }) => `stub-form:${link.token.length}`,
}));

import VerifyEmailPage, { generateMetadata } from "./page";

const readable = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ");
const render = async (locale: "en" | "fr", token?: string) =>
  renderToStaticMarkup(
    await VerifyEmailPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ token }) }),
  );
const TOKEN = `yv1.${"A".repeat(43)}`;

describe("the link of a sign-up (krizaka-internal#8149)", () => {
  it("shows the form for a link of this product, in each language, and spends nothing by being opened", async () => {
    for (const [locale, m] of [
      ["en", en],
      ["fr", fr],
    ] as const) {
      const html = await render(locale, TOKEN);
      expect(html).toContain("stub-form:");
      expect(readable(html)).toContain(m.console.verifyEmail.title);
    }
  });

  it.each([undefined, "", "garbage", `ye1.${"A".repeat(43)}`, `yv1.${"A".repeat(42)}`])(
    "shows the invalid page, with the way to a new link, for %s",
    async (token) => {
      for (const [locale, m] of [
        ["en", en],
        ["fr", fr],
      ] as const) {
        const html = await render(locale, token);
        expect(html).not.toContain("stub-form:");
        expect(readable(html)).toContain(m.console.verifyEmail.invalid);
        expect(html).toContain(`href="/${locale}/sign-up"`);
      }
    },
  );

  it("is never indexed and never leaks its link in a referrer", async () => {
    expect(await generateMetadata({ params: Promise.resolve({ locale: "en" }) })).toMatchObject({
      robots: { index: false, follow: false },
      referrer: "no-referrer",
    });
  });
});
