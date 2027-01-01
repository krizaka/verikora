// The export check of the public build (krizaka-internal#4148): the routes against lib/public-routes.mjs, then the
// shared guard of @krizaka/config (`krizaka-export-guard`, krizaka-internal#4623) for everything the pages carry.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PUBLIC_ORIGIN,
  PUBLIC_OUT_DIR,
  PUBLIC_ROOT_FILES,
  PUBLIC_ROOT_ROUTE,
} from "../lib/public-build/routes.mjs";
import { PUBLIC_ROUTES } from "../lib/public-routes.mjs";

/** HTML that is not a route: the static host's 404 page (Next writes it twice). */
const NOT_ROUTES = new Set(["/404", "/_not-found"]);

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** `fr/docs/index.html` and `fr/docs.html` are the route `/fr/docs`. */
export function routeOf(dir, file) {
  const rel = relative(dir, file)
    .replaceAll("\\", "/")
    .replace(/\.html$/, "");
  const route = `/${rel.replace(/(^|\/)index$/, "")}`.replace(/\/$/, "");
  return route === "" ? "/" : route;
}

/** The route problems of an export folder (empty = it holds exactly the public routes). */
export function checkRoutes(dir) {
  const found = files(dir)
    .filter((f) => f.endsWith(".html"))
    .map((f) => routeOf(dir, f))
    .filter((r) => !NOT_ROUTES.has(r));
  const problems = [];
  const held = [PUBLIC_ROOT_ROUTE, ...PUBLIC_ROUTES];
  for (const route of found) {
    if (!held.includes(route)) {
      problems.push(`route outside the public list: ${route}`);
    }
  }
  for (const route of held) {
    if (!found.includes(route)) {
      problems.push(`missing public route: ${route}`);
    }
  }
  return problems;
}

/** The export keeps the files a crawler and a shared link read, and the sitemap lists every public route at the address its page declares, with its slash (krizaka-internal#8508). */
export function checkSharedFiles(dir) {
  const problems = Object.keys(PUBLIC_ROOT_FILES)
    .filter((f) => !existsSync(join(dir, f)) || statSync(join(dir, f)).size === 0)
    .map((f) => `missing or empty file of the export: ${f}`);
  if (!existsSync(join(dir, "sitemap.xml"))) {
    return problems;
  }
  const sitemap = readFileSync(join(dir, "sitemap.xml"), "utf8");
  const unlisted = PUBLIC_ROUTES.filter((route) => !sitemap.includes(`<loc>${PUBLIC_ORIGIN}${route}/</loc>`));
  return [...problems, ...unlisted.map((route) => `sitemap.xml does not list ${route}`)];
}

const OG_IMAGE = /<meta[^>]*property="og:image"[^>]*content="([^"]*)"/g;

/** The path of a picture named for shared links: of the public origin, or never a file of the export. */
const pictureFile = (src) => (src.startsWith(`${PUBLIC_ORIGIN}/`) ? src.slice(PUBLIC_ORIGIN.length) : src);

/** A page that names a picture for shared links names a file the export holds. */
export function checkSharedPicture(dir) {
  return files(dir)
    .filter((f) => f.endsWith(".html"))
    .flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(OG_IMAGE)]
        .map((m) => pictureFile(m[1]))
        .filter((src) => !src.startsWith("/") || !existsSync(join(dir, src)))
        .map((src) => `og:image is not a file of the export in ${relative(dir, f).replaceAll("\\", "/")}: ${src}`),
    );
}

const PRICING_HREF = /href="([^"]*\/(?:pricing|tarifs)(?:[/?#][^"]*)?)"/g;

/** No page of the export links to a pricing route: no price is shown until sign-ups open (krizaka-internal#6071). */
export function checkNoPricingLinks(dir) {
  return files(dir)
    .filter((f) => f.endsWith(".html"))
    .flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(PRICING_HREF)].map((m) => `pricing link in ${relative(dir, f)}: ${m[1]}`),
    );
}

const CODE_ADDRESS = /\b(?:github|gitlab)\.com\/[\w./-]+/g;

/**
 * No page of the export holds a repository's address, drawn or not: a component's props travel in the page's data, its HTML and the
 * `.txt` the router reads (krizaka-internal#8083). The scripts are left out: `@krizaka/ui/sites` lists them itself, until the library
 * stops (krizaka-internal#8093). What our own files could add to a script is `checkNoOrgRecord`'s.
 */
export function checkNoCodeAddress(dir) {
  return files(dir)
    .filter((f) => /\.(?:html|txt)$/.test(f))
    .flatMap((f) =>
      [...new Set(readFileSync(f, "utf8").match(CODE_ADDRESS))].map(
        (address) => `code address in ${relative(dir, f)}: ${address}`,
      ),
    );
}

/**
 * No script of the export holds the record of `@krizaka/org` (repository addresses, demo personas, the other products): a client file
 * that imports the package ships it whole to every visitor (krizaka-internal#8083). Its mark is a retired code name, which only that record holds.
 */
export function checkNoOrgRecord(dir, codeNames) {
  if (codeNames.length === 0) {
    throw new Error("no retired code name to look for in the scripts");
  }
  return files(dir)
    .filter((f) => f.endsWith(".js"))
    .flatMap((f) => {
      const script = readFileSync(f, "utf8");
      return codeNames
        .filter((name) => script.includes(name))
        .map((name) => `organisation record in ${relative(dir, f).replaceAll("\\", "/")}: ${name}`);
    });
}

const LANGUAGES = ["fr", "en"];
const VIDEO_SRC = /\/([\w-]+)\.[0-9a-f]+\.(?:webm|mp4|jpg)\b/g;

/** Every recording on a page of /fr ends `-fr`, on a page of /en ends `-en`: a clip is never shown in the other language (krizaka-internal#6072). */
export function checkVideoLanguages(dir) {
  const problems = [];
  for (const file of files(dir).filter((f) => f.endsWith(".html"))) {
    const rel = relative(dir, file).replaceAll("\\", "/");
    const language = LANGUAGES.find((l) => rel.startsWith(`${l}/`) || rel === `${l}.html`);
    if (!language) {
      continue;
    }
    const stems = new Set([...readFileSync(file, "utf8").matchAll(VIDEO_SRC)].map((m) => m[1]));
    for (const stem of stems) {
      if (!stem.endsWith(`-${language}`)) {
        problems.push(`video not in the page language in ${rel}: ${stem}`);
      }
    }
  }
  return problems;
}

/** The export folder named on the command line, bounded to the app: a path that leaves it is refused, never read. */
export function exportDirOf(arg, appDir) {
  const dir = resolve(appDir, arg ?? PUBLIC_OUT_DIR);
  const rel = relative(appDir, dir);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`export folder outside the app: ${arg}`);
  }
  return dir;
}

/** The shared guard's bin, in the app's dependencies: run by this node, never looked up on the PATH. */
export const GUARD_BIN = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../node_modules/@krizaka/config/bin/krizaka-export-guard.mjs",
);

/** The argv of `krizaka-export-guard` for Verikora: its status and retired code names come from @krizaka/org (the bin cannot import that ESM-only package itself). */
export function guardArgs(dir, orgModule) {
  // The folder is a path inside the app, never an option: only path characters, and `./` in front so a name never reads as a flag.
  if (!/^[\w.][\w.-]*(?:\/[\w.-]+)*$/.test(dir)) {
    throw new Error(`export folder is not a plain relative path: ${dir}`);
  }
  const status = orgModule.org.products.find((p) => p.id === "verikora")?.status;
  if (!status) {
    throw new Error("verikora has no status in @krizaka/org");
  }
  const codeNames = Object.keys(orgModule.CODE_NAMES).flatMap((name) => ["--code-name", name]);
  return [`./${dir}`, "--product", "verikora", "--status", status, ...codeNames];
}

/** The scripts of the whole application, signed-in pages included: where `next build` writes them, and the option that reads them. */
const APP_SCRIPTS_DIR = ".next/static";
const APP_SCRIPTS_OPTION = "--app-scripts";

/** The application's own scripts hold no more of the company's record than the public ones (krizaka-internal#8162). */
export function checkAppScripts(appDir, codeNames) {
  const dir = join(appDir, APP_SCRIPTS_DIR);
  const holdsScripts =
    existsSync(dir) && readdirSync(dir, { recursive: true }).some((file) => String(file).endsWith(".js"));
  if (!holdsScripts) {
    throw new Error(`no built scripts in ${APP_SCRIPTS_DIR}: run the build first`);
  }
  return checkNoOrgRecord(dir, codeNames);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (process.argv[2] === APP_SCRIPTS_OPTION) {
    const held = checkAppScripts(appDir, Object.keys((await import("@krizaka/org")).CODE_NAMES));
    console.log(held.map((p) => `✗ ${p}`).join("\n") || "no script of the application holds the organisation's record");
    process.exit(held.length ? 1 : 0);
  }
  const dir = exportDirOf(process.argv[2], appDir);
  const org = await import("@krizaka/org");
  const problems = [
    ...checkRoutes(dir),
    ...checkNoPricingLinks(dir),
    ...checkNoCodeAddress(dir),
    ...checkNoOrgRecord(dir, Object.keys(org.CODE_NAMES)),
    ...checkVideoLanguages(dir),
    ...checkSharedFiles(dir),
    ...checkSharedPicture(dir),
  ];
  if (problems.length) {
    console.error(problems.map((p) => `✗ ${p}`).join("\n"));
    process.exit(1);
  }
  // The bin reads a folder inside its working directory: the app.
  const run = spawnSync(process.execPath, [GUARD_BIN, ...guardArgs(relative(appDir, dir), org)], {
    cwd: appDir,
    stdio: "inherit",
  });
  process.exit(run.status ?? 1);
}
