import type { MetadataRoute } from "next";

import { publicBuild } from "@/lib/build-target";
import { CRAWLERS } from "@/lib/seo";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

/** The signed-in space and the API: not for a crawler. */
const APP_PATHS = [
  "/api/",
  "/en/app",
  "/fr/app",
  "/en/sign-in",
  "/fr/sign-in",
  "/en/forgot-password",
  "/fr/forgot-password",
  "/en/reset-password",
  "/fr/reset-password",
];

/** The public pages are open to every crawler. The static export has no app, so its file names no app path (krizaka-internal#6594). */
export default function robots(): MetadataRoute.Robots {
  // The public file. A host that is not indexed (dev, admin, a closed deployment) is answered closed by the proxy at request time.
  const access = publicBuild ? { allow: "/" } : { allow: "/", disallow: APP_PATHS };
  return {
    rules: [{ userAgent: "*", ...access }, ...CRAWLERS.map((userAgent) => ({ userAgent, ...access }))],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
