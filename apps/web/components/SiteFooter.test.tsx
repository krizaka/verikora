import { ThemeProvider } from "@krizaka/ui/theme";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SiteHeader } from "@/components/SiteChrome";
import { ExportFooter, ProductFooter } from "@/components/SiteFooter";
import { LOCALES } from "@/lib/i18n";

const CODE = /github\.com|gitlab\.com|Source code|Code source|FSL-/i;

describe("the footer and the bar of a public page (krizaka-internal#8044)", () => {
  it("the footer and the chrome link no code", () => {
    for (const locale of LOCALES) {
      const surfaces = {
        bar: (
          <ThemeProvider>
            <SiteHeader locale={locale} current="home" />
          </ThemeProvider>
        ),
        "app footer": <ProductFooter locale={locale} />,
        "export footer": <ExportFooter locale={locale} />,
      };
      for (const [name, surface] of Object.entries(surfaces)) {
        const html = renderToStaticMarkup(surface);
        expect(html, `${locale} ${name}`).toContain("href=");
        expect(html, `${locale} ${name}`).not.toMatch(CODE);
      }
    }
  });
});
