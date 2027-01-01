/**
 * The public pages of Verikora: what anybody reads, whatever the access (krizaka-internal#8029). One list, read by the proxy (a closed
 * product serves these and nothing else), the public export and its checks, the footer and the tests. A page is added here AND reviewed for
 * server parts.
 */
export const PUBLIC_LOCALES = ["fr", "en"];

/** The page folders under `app/[locale]/` ("" is the home). */
export const PUBLIC_PAGES = ["", "docs", "contact", "privacy"];

/** Their addresses (`/fr`, `/fr/docs`, …). */
export const PUBLIC_ROUTES = PUBLIC_LOCALES.flatMap((locale) =>
  PUBLIC_PAGES.map((page) => (page ? `/${locale}/${page}` : `/${locale}`)),
);

/** What is served beside the pages: the language choice, the crawlers' files, the pictures of `app/`, and the health the platform reads. */
const PUBLIC_FILES = [
  "/",
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
  "/og.png",
  "/icon.svg",
  "/icon1.png",
  "/icon2.png",
  "/icon3.png",
  "/apple-icon.png",
  "/manifest.webmanifest",
  "/api/healthz",
];

const PUBLIC_PATHS = new Set([...PUBLIC_ROUTES, ...PUBLIC_FILES]);

/** Whether an address stays served when the product is closed: an exact address of the list, never a prefix or a pattern. */
export const isPublicPath = (pathname) => PUBLIC_PATHS.has(pathname);
