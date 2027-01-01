import { join } from "node:path";

/**
 * The public export of Verikora (krizaka-internal#4148): the pages a visitor may read on www.verikora.com while the product has no
 * accounts there. One list, read by the build script (which stages exactly these page files), the export check and its test.
 * A page is added here AND reviewed for server parts: nothing else is ever exported.
 */
export const PUBLIC_LOCALES = ["fr", "en"];

/** The page folders under `app/[locale]/` that are exported ("" is the home). */
export const PUBLIC_PAGES = ["", "docs", "contact", "privacy"];

/** The routes the export holds, as the check reads them in the output folder (`/fr`, `/fr/docs`, …). */
export const PUBLIC_ROUTES = PUBLIC_LOCALES.flatMap((locale) =>
  PUBLIC_PAGES.map((page) => (page ? `/${locale}/${page}` : `/${locale}`)),
);

/** Files of `app/` the staged project needs besides the page files (styles, icons): never a route of their own. */
export const PUBLIC_APP_ASSETS = ["globals.css", "icon.svg", "apple-icon.png"];

/**
 * What a crawler and a shared link read at the root of the export, and the file of `app/` each is rendered from, at build
 * (krizaka-internal#8508, #6594). The two route handlers of this list are the only ones the export stages.
 */
export const PUBLIC_ROOT_FILES = {
  "robots.txt": "robots.ts",
  "sitemap.xml": "sitemap.ts",
  "llms.txt": join("llms.txt", "route.ts"),
  "og.png": join("og.png", "route.tsx"),
};

/** What the staged project links to, unchanged, from `apps/web`: the code the pages import. */
export const PUBLIC_SHARED_ENTRIES = ["components", "lib", "messages", "content", "package.json", "postcss.config.mjs"];

/** The folder of `apps/web` the export is written to: read by the build, its check and the spec of www.verikora.com. */
export const PUBLIC_OUT_DIR = "out-public";

/** The target the staged build is made for (read at build time by lib/build-target.ts). */
export const PUBLIC_TARGET = "public";

/** The files of `app/` the staged project links, relative to it: the locale layout, the page of each exported folder, the assets. */
export const stagedAppFiles = () => [
  ...PUBLIC_APP_ASSETS,
  ...Object.values(PUBLIC_ROOT_FILES),
  join("[locale]", "layout.tsx"),
  ...PUBLIC_PAGES.map((page) => join("[locale]", page, "page.tsx")),
];

/** The language the root `/` shows: the same page as its own home, English being the default of the sites. */
export const PUBLIC_ROOT_LOCALE = "en";

/** The origin of the public site: the root copy names its own home as the canonical page. */
export const PUBLIC_ORIGIN = "https://www.verikora.com";

/** The root `/` is a page of the export, never an ingress rule (App Platform routes by prefix only). */
export const PUBLIC_ROOT_ROUTE = "/";

/** The canonical link of the root copy: one page for search engines, the one of the English home. */
export const rootCanonicalLink = () => `<link rel="canonical" href="${PUBLIC_ORIGIN}/${PUBLIC_ROOT_LOCALE}/">`;

const CANONICAL_LINK = /<link rel="canonical"[^>]*>/;

/** The root page: the bytes of the English home, its canonical link pointing at `/en/`, so `/` and `/en/` are one page. */
export const rootPageFromHome = (homeHtml) =>
  CANONICAL_LINK.test(homeHtml)
    ? homeHtml.replace(CANONICAL_LINK, rootCanonicalLink())
    : homeHtml.replace("</head>", `${rootCanonicalLink()}</head>`);
