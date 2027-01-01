import { ErrorPage } from "@krizaka/ui/error-page";
import { Mascot } from "@krizaka/ui/mascots";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ButtonLink } from "@/components/ButtonLink";
import { productClosed } from "@/lib/access/access";
import { asLocale, getDictionary } from "@/lib/i18n";
import { pagePath } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const t = getDictionary(asLocale((await params).locale)).closed;
  return { title: t.title, robots: { index: false, follow: false } };
}

/** What every door shows while nobody may use the product (`APP_ACCESS=closed`): the proxy sends it in place of the page asked for. No form. */
export default async function ClosedPage({ params }: Readonly<{ params: Promise<{ locale: string }> }>) {
  if (!productClosed()) {
    notFound();
  }
  const locale = asLocale((await params).locale);
  const t = getDictionary(locale).closed;
  return (
    <main id="content">
      <ErrorPage
        code="403"
        mascot={<Mascot bird="owl" mood="empty" size={120} />}
        title={t.title}
        text={t.text}
        actions={
          <ButtonLink href={pagePath(locale, "home")} variant="primary" size="lg" shape="cut">
            {t.home}
          </ButtonLink>
        }
        data-testid="product-closed"
      />
    </main>
  );
}
