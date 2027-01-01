import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { ThemeProvider } from "@krizaka/ui/theme";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import sitemap from "@/app/sitemap";
import { SiteHeader } from "@/components/SiteChrome";
import { ProductFooter } from "@/components/SiteFooter";

import { LOCALES } from "../i18n";
import { llmsText } from "../seo";
import { PAGES } from "../site";

/**
 * No public page shows a price and no flag can bring one back (founder, 2026-12-22, krizaka-internal#7637). The grid lives in the
 * signed-in app only (`/app/plans`). The export has its own guard: `scripts/check-public-export.mjs`.
 */
const ROOT = join(import.meta.dirname, "../..");
/** The route groups a visitor cannot read: the signed-in app and the administration. */
const SIGNED_IN = new Set(["(app)", "(admin)"]);
const PRICE_SEGMENTS = new Set(["pricing", "tarifs"]);
const PRICE_LINK = /\/(pricing|tarifs)\b/;

const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" }).map((file) => join(dir, file));
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const segments = (file: string) => file.split(sep);
const priceLinks = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href ?? "").filter((href) => PRICE_LINK.test(href));

describe("no price on a public page (krizaka-internal#7637)", () => {
  it("no public route can show a price", () => {
    const pages = files("app").filter((file) => segments(file).at(-1) === "page.tsx");
    const open = pages.filter((file) => !segments(file).some((segment) => SIGNED_IN.has(segment)));
    expect(open).toContain(join("app", "[locale]", "page.tsx"));
    expect(open.filter((file) => segments(file).some((segment) => PRICE_SEGMENTS.has(segment)))).toEqual([]);
    expect(open.filter((file) => read(file).includes("PricingContent"))).toEqual([]);

    expect(PAGES).not.toContain("pricing");
    const self = relative(ROOT, import.meta.filename);
    const sources = ["app", "components", "lib"].flatMap(files).filter((file) => /\.(tsx?|mjs)$/.test(file));
    expect(sources.filter((file) => file !== self && read(file).includes("PRICING_PUBLISHED"))).toEqual([]);
  });

  it("no public surface links to a price page", () => {
    for (const locale of LOCALES) {
      const bar = createElement(ThemeProvider, null, createElement(SiteHeader, { locale, current: "home" }));
      expect(priceLinks(renderToStaticMarkup(bar)), `${locale} bar`).toEqual([]);
      expect(priceLinks(renderToStaticMarkup(ProductFooter({ locale }))), `${locale} footer`).toEqual([]);
    }
    expect(sitemap().filter((entry) => PRICE_LINK.test(entry.url))).toEqual([]);
    expect(llmsText()).not.toMatch(PRICE_LINK);
  });
});
