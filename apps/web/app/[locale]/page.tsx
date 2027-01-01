import "@krizaka/ui/beta.css";
import "@krizaka/ui/product-page.css";

import type { Metadata } from "next";

import { BarQueryRoot } from "@/components/BarSession";
import { PublicHome } from "@/components/home/PublicHome";
import { SiteHeader } from "@/components/SiteChrome";
import { ProductFooter } from "@/components/SiteFooter";
import { asLocale } from "@/lib/i18n";
import { pageMetadata, siteJsonLd } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return pageMetadata(asLocale((await params).locale), "home");
}

/**
 * The home (krizaka-internal#8652): the bar, the validated page (`PublicHome`), the footer. It holds no words: they come from the
 * catalogue (`publicHome`) and the recorded runs. Static. `beta.css` and `product-page.css` dress
 * the library's `GivenReceived` and the finding cards in it.
 */
export default async function Home({ params }: Readonly<{ params: Promise<{ locale: string }> }>) {
  const locale = asLocale((await params).locale);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(siteJsonLd(locale)) }} />
      <BarQueryRoot>
        <SiteHeader locale={locale} current="home" provider={false} />
        <main id="content" data-landing>
          <PublicHome locale={locale} />
        </main>
      </BarQueryRoot>
      <ProductFooter locale={locale} />
    </>
  );
}
