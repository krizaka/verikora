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

/** What the staged project links to, unchanged, from `apps/web`: the code the pages import. */
export const PUBLIC_SHARED_ENTRIES = ["components", "lib", "messages", "content", "package.json", "postcss.config.mjs"];

/** The folder of `apps/web` the export is written to: read by the build, its check and the spec of www.verikora.com. */
export const PUBLIC_OUT_DIR = "out-public";

/** The target the staged build is made for (read at build time by lib/build-target.ts). */
export const PUBLIC_TARGET = "public";

/** The files of `app/` the staged project links, relative to it: the locale layout, the page of each exported folder, the assets. */
export const stagedAppFiles = () => [
  ...PUBLIC_APP_ASSETS,
  join("[locale]", "layout.tsx"),
  ...PUBLIC_PAGES.map((page) => join("[locale]", page, "page.tsx")),
];

/** The root `/` is a page of the export, never an ingress rule (App Platform routes by prefix only): it sends the visitor to the default language. */
export const PUBLIC_ROOT_ROUTE = "/";

/** The static root page: a meta refresh and a plain link to the French home, kept out of search results. */
export const rootPageHtml = () => {
  const home = `/${PUBLIC_LOCALES[0]}/`;
  return `<!doctype html>
<html lang="${PUBLIC_LOCALES[0]}">
<head>
<meta charset="utf-8">
<title>Verikora</title>
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${home}">
<link rel="canonical" href="${home}">
</head>
<body><p><a href="${home}">Verikora</a></p></body>
</html>
`;
};
