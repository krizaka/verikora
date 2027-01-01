import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ThemeProvider } from "@krizaka/ui/theme";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { type Locale, LOCALES } from "@/lib/i18n";
import type { PageId } from "@/lib/site";

import { SiteHeader } from "./SiteChrome";

const bar = (locale: Locale, current: PageId = "home") =>
  renderToStaticMarkup(
    <ThemeProvider>
      <SiteHeader locale={locale} current={current} />
    </ThemeProvider>,
  );
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];
const hrefs = (html: string) => tags(html, "a").map((a) => /href="([^"]*)"/.exec(a)?.[1]);

const WORDS = {
  fr: {
    nav: "Principale",
    links: ["Ses limites", "Vos documents"],
    theme: "Changer le thème",
    language: "Langue",
    current: "Français",
    skip: "Aller au contenu",
  },
  en: {
    nav: "Main",
    links: ["Its limits", "Your documents"],
    theme: "Change the theme",
    language: "Language",
    current: "English",
    skip: "Skip to content",
  },
} as const;

describe("the bar of the public pages (krizaka-internal#8083)", () => {
  it("the home's bar holds the mark, two anchors, the theme and the language", () => {
    for (const locale of LOCALES) {
      const html = bar(locale);
      const words = WORDS[locale];
      expect(html).toContain(`aria-label="${words.nav}"`);
      const brand = /<a [^>]*href="\/(?:fr|en)"[^>]*>(<svg.*?<\/svg>)([^<]*)<\/a>/s.exec(html);
      expect(brand?.[1]).toContain('width="24"');
      expect(brand?.[2]).toBe("Verikora");
      for (const label of words.links) {
        expect(html.split(`>${label}<`), label).toHaveLength(2);
      }
      expect(hrefs(html).filter((href) => href?.includes("#"))).toHaveLength(3);
      expect(html).toContain(`aria-label="${words.language}: ${words.current}"`);
      expect(tags(html, "button").find((b) => b.includes(`aria-label="${words.theme}"`))).toContain("size-11");
      expect(html).not.toMatch(/pricing|tarif|\bprix\b|github|par Krizaka|by Krizaka/i);
    }
  });

  it("the bar is as wide as the page, and scrolling never narrows it", () => {
    const html = bar("fr");
    const header = tags(html, "header")[0];
    expect(header).toContain("max-w-[calc(var(--kz-page-max,72rem)+2.5rem)]");
    expect(readFileSync(join(__dirname, "SiteBar.tsx"), "utf8")).toContain("compactAfter={false}");
  });

  it("on another page the anchors lead to the home's sections", () => {
    for (const locale of LOCALES) {
      for (const page of ["docs", "contact", "privacy"] as const) {
        const anchors = hrefs(bar(locale, page)).filter((href) => href?.includes("/") && href.includes("#"));
        expect(anchors).toEqual([`/${locale}#limites`, `/${locale}#documents`]);
      }
    }
  });

  it("the first stop is the skip link to the content", () => {
    for (const locale of LOCALES) {
      const html = bar(locale);
      const first = /<(?:a|button|input|select|textarea|summary)\b[^>]*>[^<]*/.exec(html)?.[0];
      expect(first).toContain('href="#content"');
      expect(first?.endsWith(`>${WORDS[locale].skip}`)).toBe(true);
    }
  });

  it("the first visit follows the system's theme", () => {
    const layout = readFileSync(join(__dirname, "../app/[locale]/layout.tsx"), "utf8");
    expect(layout).toContain("<ThemeScript />");
    expect(layout).toContain("<ThemeProvider>");
    expect(layout).not.toContain("defaultMode");
  });
});
