import { PUBLIC_LOCALES, PUBLIC_ORIGIN } from "./routes.mjs";

/** The files a crawler and a shared link read at the root of the export (krizaka-internal#8508). */
export const SHARED_FILES = ["robots.txt", "sitemap.xml", "og.png", "llms.txt"];

/** The same list of routes the export holds: every page is open to every crawler, the sitemap names the file. */
export const robotsTxt = () => `User-agent: *\nAllow: /\n\nSitemap: ${PUBLIC_ORIGIN}/sitemap.xml\n`;

const urlOf = (route) => `${PUBLIC_ORIGIN}${route}`;

/** The same page in each language: each is the other's hreflang alternate. */
const alternatesOf = (route) => {
  const page = route.split("/").slice(2).join("/");
  return PUBLIC_LOCALES.map((l) => [l, urlOf(page ? `/${l}/${page}` : `/${l}`)]);
};

/** The sitemap of the public routes, in both languages, with their hreflang alternates. */
export function sitemapXml(routes) {
  const entries = routes.map((route) => {
    const links = alternatesOf(route).map(
      ([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${href}"/>`,
    );
    return `  <url>\n    <loc>${urlOf(route)}</loc>\n${links.join("\n")}\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join("\n")}\n</urlset>\n`;
}
