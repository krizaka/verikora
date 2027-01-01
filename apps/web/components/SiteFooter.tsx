import { org } from "@krizaka/org";
import { SiteFooter as FamilyFooter, SiteFooterColumn, SiteFooterLink } from "@krizaka/ui/site-footer";
import { orgFamilyLabels } from "@krizaka/ui/sites";
import Link from "next/link";

import { BRAND_ID, PRODUCT_NAME } from "@/lib/brand";
import { publicBuild } from "@/lib/build-target";
import { type Locale, translator } from "@/lib/i18n";
import { indexable } from "@/lib/indexing";
import { isListed } from "@/lib/listed";
import { publicFooter } from "@/lib/public-footer";
import { APP_VERSION, contactHref, pagePath } from "@/lib/site";

/**
 * The footer is @krizaka/ui's SiteFooter in product mode (`family={false}`): the product's pages and its contact, no link to the code,
 * the publisher line « A Krizaka product » (→ www.krizaka.com), DEV · the version. The signature line (« Une entreprise de
 * Technologies Krizaka · Fait à Montréal ») and the legal links (privacy, terms: once, in the legal line) are the organisation's own facts
 * (`@krizaka/org`), never typed here. « Support » is Krizaka's contact form (kind + product in the link), never an address.
 */
export function ProductFooter({ locale }: Readonly<{ locale: Locale }>) {
  return publicBuild ? <ExportFooter locale={locale} /> : <AppFooter locale={locale} />;
}

/**
 * The public export's footer (krizaka-internal#4634): the same SiteFooter as every page, drawn from its data
 * (`content/public-footer.json`): grouped columns of the pages the export holds, then one legal line (the publisher's legal
 * identity), no version. Not the `PublicFooter` of @krizaka/ui: its links are styled by a sheet only the home loads. What it is given
 * travels in the page to the browser, so it gets the fields it draws and never `org`, which holds every repository (krizaka-internal#8083).
 */
export function ExportFooter({ locale }: Readonly<{ locale: Locale }>) {
  return (
    <FamilyFooter
      current={BRAND_ID}
      family={false}
      config={publicFooter(locale)}
      aria-label={translator(locale)("chrome.footerLabel")}
    />
  );
}

/** The dev app's footer: every page it serves, its contact, the version and the environment. */
function AppFooter({ locale }: Readonly<{ locale: Locale }>) {
  const t = translator(locale);
  // The family's status words are never drawn in product mode, but they travel in the page payload: « soon » is no offer (export guard).
  const words = orgFamilyLabels(org, locale);
  const footerLabels = { ...words, status: { ...words.status, upcoming: t("chrome.footerPlanned") } };
  return (
    <FamilyFooter
      current={BRAND_ID}
      family={false}
      labels={footerLabels}
      org={org}
      legal={
        <>
          <SiteFooterLink asChild>
            <Link href={pagePath(locale, "privacy")}>{t("chrome.legal")}</Link>
          </SiteFooterLink>
          {isListed("terms") ? (
            <SiteFooterLink asChild>
              <Link href={pagePath(locale, "terms")}>{t("chrome.terms")}</Link>
            </SiteFooterLink>
          ) : null}
        </>
      }
      version={APP_VERSION}
      aria-label={t("chrome.footerLabel")}
      env={publicBuild || indexable() ? undefined : "DEV"}
      data-testid="app-version"
    >
      <SiteFooterColumn title={PRODUCT_NAME}>
        {isListed("download") ? (
          <SiteFooterLink asChild>
            <Link href={pagePath(locale, "download")}>{t("chrome.download")}</Link>
          </SiteFooterLink>
        ) : null}
        <SiteFooterLink asChild>
          <Link href={pagePath(locale, "docs")}>{t("chrome.docs")}</Link>
        </SiteFooterLink>
        <SiteFooterLink asChild>
          <Link href={pagePath(locale, "contact")}>{t("chrome.contact")}</Link>
        </SiteFooterLink>
        <SiteFooterLink href={contactHref("verikora-footer", locale)}>{t("chrome.support")}</SiteFooterLink>
      </SiteFooterColumn>
    </FamilyFooter>
  );
}
