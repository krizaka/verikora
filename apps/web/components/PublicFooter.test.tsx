import { org } from "@krizaka/org";
import { footerSettingsProblems } from "@krizaka/ui/site-footer";
import { ThemeProvider } from "@krizaka/ui/theme";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SiteHeader } from "@/components/SiteChrome";
import { ExportFooter } from "@/components/SiteFooter";
import { type Locale, LOCALES } from "@/lib/i18n";
import { PUBLIC_ROUTES } from "@/lib/public-build/routes.mjs";
import { PUBLIC_FOOTER, publicFooter, type PublicFooterData } from "@/lib/public-footer";

const internal = (href: string) => href.startsWith("/");
const footerHtml = (locale: Locale) => renderToStaticMarkup(<ExportFooter locale={locale} />);
const navNames = (html: string) => [...html.matchAll(/<nav\b[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);

describe("the public export's footer (krizaka-internal#4634)", () => {
  it.each(LOCALES)("%s: every internal link is a page the export holds", (locale) => {
    const config = publicFooter(locale);
    const links = [...config.columns.flatMap((c) => c.links), ...config.legal.links];
    expect(links.length).toBeGreaterThan(0);
    for (const l of links.filter((l) => internal(l.href))) {
      expect(PUBLIC_ROUTES, l.href).toContain(l.href);
    }
  });

  it("a page the export does not hold is dropped, and a column left empty with it", () => {
    const footer: PublicFooterData = {
      ...PUBLIC_FOOTER,
      columns: [
        { id: "a", titleKey: "meta.siteName", links: [{ labelKey: "chrome.download", page: "download" }] },
        { id: "b", titleKey: "meta.siteName", links: [{ labelKey: "chrome.terms", page: "terms" }] },
        { id: "c", titleKey: "meta.siteName", links: [{ labelKey: "chrome.docs", page: "docs" }] },
      ],
    };
    const config = publicFooter("fr", footer);
    expect(config.columns.map((c) => c.id)).toEqual(["c"]);
    expect(config.columns[0]?.links.map((l) => l.href)).toEqual(["/fr/docs"]);
  });

  it("the columns are the product and the publisher, with no price and no code link", () => {
    const drawn = (locale: Locale) =>
      publicFooter(locale).columns.map((c) => [c.title, c.links.map((l) => [l.label, l.href])]);
    expect(drawn("fr")).toEqual([
      [
        "Verikora",
        [
          ["Accueil", "/fr"],
          ["Documentation", "/fr/docs"],
        ],
      ],
      [
        "Éditeur",
        [
          ["Contact", "/fr/contact"],
          ["Krizaka", "https://www.krizaka.com/fr"],
        ],
      ],
    ]);
    expect(drawn("en")).toEqual([
      [
        "Verikora",
        [
          ["Home", "/en"],
          ["Documentation", "/en/docs"],
        ],
      ],
      [
        "Publisher",
        [
          ["Contact", "/en/contact"],
          ["Krizaka", "https://www.krizaka.com/en"],
        ],
      ],
    ]);
    for (const locale of LOCALES) {
      expect(footerHtml(locale)).not.toMatch(/pricing|tarif|\bprix\b|github\.com|source code|code source/i);
      expect(publicFooter(locale).legal.showVersion).toBe(false);
      expect(new Set(publicFooter(locale).social?.map((s) => s.id))).toEqual(
        new Set(["instagram", "youtube", "linkedin"]),
      );
    }
  });

  it("the footer's navigation is named apart from the bar's", () => {
    const names = { fr: "Liens du pied de page", en: "Footer links" };
    for (const locale of LOCALES) {
      const bar = renderToStaticMarkup(
        <ThemeProvider>
          <SiteHeader locale={locale} current="home" />
        </ThemeProvider>,
      );
      expect(navNames(footerHtml(locale))).toEqual([names[locale]]);
      expect(navNames(bar)).not.toContain(names[locale]);
    }
  });

  it("the browser receives only what the footer draws, never the organisation's whole record", () => {
    for (const locale of LOCALES) {
      const { props } = ExportFooter({ locale });
      expect(new Set(Object.keys(props))).toEqual(new Set(["current", "family", "config", "aria-label"]));
      const html = footerHtml(locale).replaceAll("&#x27;", "'");
      const { columns, legal, social } = publicFooter(locale);
      for (const link of [...columns.flatMap((c) => c.links), ...legal.links, ...(social ?? [])]) {
        expect(html).toContain(`href="${link.href}"`);
        expect(html).toContain(link.label);
      }
      expect(JSON.stringify(props)).not.toMatch(/git(?:hub|lab)\.com/);
    }
  });

  it("the legal line is the publisher's identity from @krizaka/org, never typed", () => {
    for (const locale of LOCALES) {
      const { legal } = publicFooter(locale);
      expect(legal.legalName).toBe(org.company.legalName);
      expect(legal.neq).toBeUndefined();
      expect(legal.city).toBe(`${org.company.city} (${org.company.region})`);
      expect(footerHtml(locale)).toContain("Technologies Krizaka Inc. · Montréal (Québec)");
      expect(footerHtml(locale)).not.toContain("NEQ");
    }
  });

  it("the data passes the footer rules of @krizaka/ui (no duplicate, no empty column, no development address)", () => {
    for (const locale of LOCALES) {
      const config = publicFooter(locale);
      const settings = {
        labelKey: "x",
        columns: config.columns.map((c) => ({
          id: c.id,
          titleKey: c.title,
          links: c.links.map((l) => ({ label: l.label, href: l.href })),
        })),
        legal: { ...config.legal, links: config.legal.links.map((l) => ({ label: l.label, href: l.href })) },
      };
      expect(footerSettingsProblems(settings)).toEqual([]);
    }
  });

  it.each(LOCALES)("%s: renders without a version pill, a sign-in, a download or terms", (locale) => {
    const html = footerHtml(locale);
    expect(html).not.toMatch(/v\d+\.\d+\.\d+/);
    expect(html).not.toMatch(/\/(download|terms|sign-in|login)\b/);
    expect(html).toContain(org.company.legalName);
  });
});
