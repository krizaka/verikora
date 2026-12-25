"use client";

import { VerikoraLogo } from "@krizaka/ui";
import { languagesFor } from "@krizaka/ui/language-switch";
import { NavBar } from "@krizaka/ui/nav-bar";
import { SkipLink } from "@krizaka/ui/skip-link";
import { ThemeToggle } from "@krizaka/ui/theme";
import Link from "next/link";
import { Fragment } from "react";

import { BarActions, BarQueryRoot } from "@/components/BarSession";
import { type Locale, translator } from "@/lib/i18n";
import { MENU, menuHref } from "@/lib/nav";
import { type PageId, pagePath } from "@/lib/site";

/** The order the languages are offered in, as on the validated boards. */
const LANGUAGES = ["fr", "en"] as const;

export type SiteBarProps = Readonly<{ locale: Locale; current: PageId; product: string; provider?: boolean }>;

/**
 * The bar of the public pages (krizaka-internal#8083), the validated home's own: the mark and the name, the home's three sections
 * (lib/nav.ts; from another page they lead back to the home), the theme and the language, as wide as the page. Before it, the skip
 * link: the first stop of the keyboard. In development `BarSession` adds the way into the app (« Sign in », the avatar), a client
 * island: the pages stay static. The docs, the contact and the legal pages live in the footer; no price, no link to the code.
 * `product`: the name to draw, given by the server (`SiteHeader`): this file runs in the browser and never imports `@krizaka/org`.
 * `provider`: false when the page already wraps the bar in `BarQueryRoot` (the home shares the session answer with its hero).
 */
export function SiteBar({ locale, current, product, provider = true }: SiteBarProps) {
  const t = translator(locale);
  const Root = provider ? BarQueryRoot : Fragment;
  const languages = languagesFor(pagePath(locale, current), LANGUAGES);
  const items = MENU.map((m) => ({ id: m.id, href: menuHref(locale, m), label: t(`chrome.nav.${m.id}`) }));
  const theme = <ThemeToggle label={t("chrome.themeToggle")} className="size-11" />;
  const language = (
    <NavBar.Language label={t("chrome.languageLabel")} current={locale} languages={languages} linkAs={Link} />
  );
  return (
    <>
      <SkipLink>{t("chrome.skip")}</SkipLink>
      <div className="pointer-events-none sticky top-0 z-50 h-0 px-3" data-site-bar>
        <Root>
          {/* 12 px under the notice (or the top): an offset that takes no room in the flow, so nothing moves below it. */}
          <div className="relative top-3">
            <NavBar.Root
              label={t("chrome.navLabel")}
              compactAfter={false}
              className="pointer-events-auto max-w-[calc(var(--kz-page-max,72rem)+2.5rem)]"
            >
              <NavBar.Brand asChild className="min-h-11">
                <Link href={pagePath(locale, "home")} aria-label={t("chrome.brandHome")}>
                  <VerikoraLogo size={24} animated={false} />
                  {product}
                </Link>
              </NavBar.Brand>
              <NavBar.Items>
                {items.map((i) => (
                  <NavBar.Link key={i.id} asChild className="h-11 md:max-lg:px-2.5">
                    <Link href={i.href}>{i.label}</Link>
                  </NavBar.Link>
                ))}
              </NavBar.Items>

              <NavBar.Actions className="gap-1">
                <span className="hidden items-center gap-1 md:inline-flex">
                  {theme}
                  {language}
                </span>
                <BarActions locale={locale} placement="bar" />

                <NavBar.Mobile
                  openLabel={t("chrome.menu.label")}
                  closeLabel={t("chrome.menu.label")}
                  className="max-h-[calc(100dvh-6rem)] gap-1 overflow-y-auto overscroll-contain p-3"
                >
                  {items.map((i) => (
                    <NavBar.MobileLink key={i.id} asChild>
                      <Link href={i.href}>{i.label}</Link>
                    </NavBar.MobileLink>
                  ))}
                  <NavBar.MobilePreferences label={t("chrome.preferences")}>
                    {theme}
                    {language}
                  </NavBar.MobilePreferences>
                  <BarActions locale={locale} placement="panel" />
                </NavBar.Mobile>
              </NavBar.Actions>
            </NavBar.Root>
          </div>
        </Root>
      </div>
    </>
  );
}
