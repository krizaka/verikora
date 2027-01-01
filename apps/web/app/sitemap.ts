import type { MetadataRoute } from "next";

import { publicBuild } from "@/lib/build-target";
import { type Locale, LOCALES } from "@/lib/i18n";
import { isListed } from "@/lib/listed";
import { type PageId, pagePath, PAGES, SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

/** The public site claims no date: its build does not know when a page's words last changed. The app keeps the build's, which the family's check still asks for (krizaka-internal#8585). */
const dated = publicBuild ? {} : { lastModified: new Date() };

/** The address a page declares as its own: the static export serves folders, so it ends with a slash there (`trailingSlash`). */
const address = (locale: Locale, page: PageId) => `${SITE_URL}${pagePath(locale, page)}${publicBuild ? "/" : ""}`;

/** The public pages, in both languages, each the other's hreflang alternate. A parked page is listed only once it is public (lib/listed.ts). */
export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.filter(isListed).flatMap((page) => {
    const languages = {
      ...Object.fromEntries(LOCALES.map((l) => [l, address(l, page)])),
      "x-default": address("fr", page),
    };
    return LOCALES.map((l) => ({ url: address(l, page), ...dated, alternates: { languages } }));
  });
}
