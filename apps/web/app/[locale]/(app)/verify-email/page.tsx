import { Alert } from "@krizaka/ui/alert";
import type { Metadata } from "next";
import Link from "next/link";

import { AuthShell } from "@/components/console/AuthShell";
import { OpenAccountForm } from "@/components/console/OpenAccountForm";
import { asLocale, getDictionary } from "@/lib/i18n";
import { isVerifyToken } from "@/lib/signup";

export const dynamic = "force-dynamic";

/** The link carries a secret: no referrer leaves this page, and no robot indexes it. */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const t = getDictionary(asLocale((await params).locale));
  return { title: t.console.verifyEmail.title, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** The mailed link of a sign-up lands here. Opening the page spends nothing (a mail scanner may open it): the form's POST opens the account. */
export default async function VerifyEmail({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ locale: string }>; searchParams: Promise<{ token?: string }> }>) {
  const locale = asLocale((await params).locale);
  const token = (await searchParams).token;
  const { verifyEmail: t, signUp } = getDictionary(locale).console;
  const valid = isVerifyToken(token);
  return (
    <AuthShell
      locale={locale}
      promise={signUp.promise}
      title={valid ? t.title : t.invalidTitle}
      description={valid ? t.lead : t.invalid}
      footer={
        <Link className="font-semibold text-fg-accent" href={`/${locale}/sign-in`}>
          {signUp.haveAccount}
        </Link>
      }
    >
      {valid ? (
        <OpenAccountForm link={{ token }} />
      ) : (
        <Alert tone="warning">
          <Link className="font-semibold underline" href={`/${locale}/sign-up`}>
            {t.again}
          </Link>
        </Alert>
      )}
    </AuthShell>
  );
}
