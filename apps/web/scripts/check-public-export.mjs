// The export check of the public build (krizaka-internal#4148): the routes against lib/public-build/routes.mjs, then the
// shared guard of @krizaka/config (`krizaka-export-guard`, krizaka-internal#4623) for everything the pages carry.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PUBLIC_OUT_DIR, PUBLIC_ROOT_ROUTE, PUBLIC_ROUTES } from "../lib/public-build/routes.mjs";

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
  for (const route of found) if (!held.includes(route)) problems.push(`route outside the public list: ${route}`);
  for (const route of held) if (!found.includes(route)) problems.push(`missing public route: ${route}`);
  return problems;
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
 * stops (krizaka-internal#8159). What our own files could add to a script is `checkNoOrgRecord`'s.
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
    if (!language) continue;
    const stems = new Set([...readFileSync(file, "utf8").matchAll(VIDEO_SRC)].map((m) => m[1]));
    for (const stem of stems)
      if (!stem.endsWith(`-${language}`)) problems.push(`video not in the page language in ${rel}: ${stem}`);
  }
  return problems;
}

/** The export folder named on the command line, bounded to the app: a path that leaves it is refused, never read. */
export function exportDirOf(arg, appDir) {
  const dir = resolve(appDir, arg ?? PUBLIC_OUT_DIR);
  const rel = relative(appDir, dir);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`export folder outside the app: ${arg}`);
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
  if (!/^[\w.][\w.-]*(?:\/[\w.-]+)*$/.test(dir)) throw new Error(`export folder is not a plain relative path: ${dir}`);
  const status = orgModule.org.products.find((p) => p.id === "verikora")?.status;
  if (!status) throw new Error("verikora has no status in @krizaka/org");
  const codeNames = Object.keys(orgModule.CODE_NAMES).flatMap((name) => ["--code-name", name]);
  return [`./${dir}`, "--product", "verikora", "--status", status, ...codeNames];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const dir = exportDirOf(process.argv[2], appDir);
  const org = await import("@krizaka/org");
  const problems = [
    ...checkRoutes(dir),
    ...checkNoPricingLinks(dir),
    ...checkNoCodeAddress(dir),
    ...checkNoOrgRecord(dir, Object.keys(org.CODE_NAMES)),
    ...checkVideoLanguages(dir),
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
