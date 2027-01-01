import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  checkAppScripts,
  checkNoCodeAddress,
  checkNoOrgRecord,
  checkNoPricingLinks,
  checkRoutes,
  checkSharedFiles,
  checkSharedPicture,
  checkVideoLanguages,
  exportDirOf,
  GUARD_BIN,
  guardArgs,
  routeOf,
} from "../../scripts/check-public-export.mjs";
import { PUBLIC_ROUTES } from "../public-routes.mjs";
import { rootPageFromHome } from "./routes.mjs";

/** The export check of the public build (krizaka-internal#4148): a clean export passes; each way out of the list fails. */
let dir: string;
const put = (file: string, text = "<html></html>") => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const HOME =
  '<html lang="en"><head><link rel="canonical" href="https://www.verikora.com/en"></head><body></body></html>';
const PICTURE = '<html><head><meta property="og:image" content="https://www.verikora.com/og.png"/></head></html>';
const sitemapOf = (routes: string[]) =>
  routes.map((route) => `<url><loc>https://www.verikora.com${route}/</loc></url>`).join("");
const cleanExport = () => {
  for (const route of PUBLIC_ROUTES) {
    put(`${route.slice(1)}/index.html`, PICTURE);
  }
  put("robots.txt", "User-Agent: *");
  put("sitemap.xml", sitemapOf(PUBLIC_ROUTES));
  put("og.png", "png");
  put("llms.txt", "# Verikora");
  put("index.html", rootPageFromHome(HOME));
  put("404.html");
  put("_not-found/index.html");
  put("_next/static/chunks/app.js", "export const a = 1;");
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "public-export-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the exported routes", () => {
  it("are the four pages in both languages, nothing else", () => {
    expect(PUBLIC_ROUTES).toEqual([
      "/fr",
      "/fr/docs",
      "/fr/contact",
      "/fr/privacy",
      "/en",
      "/en/docs",
      "/en/contact",
      "/en/privacy",
    ]);
  });

  it("are read from a folder or a flat file alike", () => {
    expect(routeOf("/o", "/o/fr/docs/index.html")).toBe("/fr/docs");
    expect(routeOf("/o", "/o/fr/docs.html")).toBe("/fr/docs");
    expect(routeOf("/o", "/o/fr/index.html")).toBe("/fr");
  });
});

describe("the export check", () => {
  it("passes on the public pages and the host's 404", () => {
    cleanExport();
    expect(checkRoutes(dir)).toEqual([]);
  });

  it.each([
    "fr/sign-in",
    "en/download",
    "fr/terms",
    "en/app",
    "fr/rapport/abc",
    "fr/pricing",
    "en/pricing",
    "fr/tarifs",
  ])("fails on the route /%s", (route) => {
    cleanExport();
    put(`${route}/index.html`);
    expect(checkRoutes(dir)).toContain(`route outside the public list: /${route}`);
  });

  it("fails on a missing public route", () => {
    cleanExport();
    rmSync(join(dir, "en/docs"), { recursive: true });
    expect(checkRoutes(dir)).toContain("missing public route: /en/docs");
  });
});

describe("the pricing links check", () => {
  it.each(["/fr/pricing/", "/en/pricing", "/fr/tarifs"])("fails on a page that links to %s", (href) => {
    cleanExport();
    put("fr/index.html", `<html><a href="${href}">Prices</a></html>`);
    expect(checkNoPricingLinks(dir)).toEqual([`pricing link in ${join("fr", "index.html")}: ${href}`]);
  });

  it("passes on a clean export", () => {
    cleanExport();
    expect(checkNoPricingLinks(dir)).toEqual([]);
  });
});

/** What a page carries, drawn or not: a component's props travel in the page's own data (krizaka-internal#8083). */
describe("the code addresses check", () => {
  it.each([
    ["fr/index.html", '<script>self.__next_f.push([1,"https://github.com/krizaka/verikora"])</script>'],
    ["fr/index.txt", '{"source":"https://github.com/krizaka/verikora"}'],
  ])("fails on %s when its data holds a repository", (file, text) => {
    cleanExport();
    put(file, text);
    expect(checkNoCodeAddress(dir)).toEqual([`code address in ${file}: github.com/krizaka/verikora`]);
  });

  it("passes on a clean export", () => {
    cleanExport();
    expect(checkNoCodeAddress(dir)).toEqual([]);
  });
});

/** A client file that imports `@krizaka/org` ships its whole record to every visitor; the retired code names are its mark (krizaka-internal#8083). */
describe("the org record check", () => {
  const SCRIPT = "_next/static/chunks/record.js";
  it("fails on a script that holds the organisation's record", async () => {
    const { CODE_NAMES } = await import("@krizaka/org");
    const names = Object.keys(CODE_NAMES);
    cleanExport();
    put(SCRIPT, `let e=${JSON.stringify(CODE_NAMES)};`);
    expect(names.length).toBeGreaterThan(0);
    expect(checkNoOrgRecord(dir, names)).toEqual(names.map((name) => `organisation record in ${SCRIPT}: ${name}`));
  });

  it("passes on a clean export", () => {
    cleanExport();
    expect(checkNoOrgRecord(dir, ["yomizaka"])).toEqual([]);
  });

  it("a retired code name in a signed-in script is refused", () => {
    expect(() => checkAppScripts(dir, ["yomizaka"])).toThrow(/run the build first/);
    put(".next/static/media/mark.svg", "<svg/>");
    expect(() => checkAppScripts(dir, ["yomizaka"])).toThrow(/run the build first/);
    put(".next/static/chunks/app/page.js", 'let e={yomizaka:"folioviv"};');
    expect(checkAppScripts(dir, ["yomizaka"])).toEqual(["organisation record in chunks/app/page.js: yomizaka"]);
    put(".next/static/chunks/app/page.js", "let e={};");
    expect(checkAppScripts(dir, ["yomizaka"])).toEqual([]);
  });

  it("refuses to judge without a code name to look for", () => {
    cleanExport();
    expect(() => checkNoOrgRecord(dir, [])).toThrow(/code name/);
  });
});

describe("exportDirOf", () => {
  const app = "/repo/apps/web";
  it("defaults to out-public in the app", () => {
    expect(exportDirOf(undefined, app)).toBe("/repo/apps/web/out-public");
  });
  it("accepts a folder inside the app", () => {
    expect(exportDirOf("out-public", app)).toBe("/repo/apps/web/out-public");
  });
  it("refuses a folder outside the app", () => {
    expect(() => exportDirOf("../../etc", app)).toThrow(/outside/);
    expect(() => exportDirOf("/etc", app)).toThrow(/outside/);
  });
});

/** The shared guard (@krizaka/config export-guard, krizaka-internal#4623) judges what the pages carry: red on a sign-in link, green on a clean export. */
describe("the shared export guard", () => {
  const appDir = join(__dirname, "../..");
  const guard = async (folder: string) => {
    const org = await import("@krizaka/org");
    const args = guardArgs(relative(appDir, folder), org);
    return spawnSync(process.execPath, [GUARD_BIN, ...args], { cwd: appDir, encoding: "utf8" });
  };
  it("refuses a folder that could read as an option or leave the app", async () => {
    const org = await import("@krizaka/org");
    expect(() => guardArgs("--help", org)).toThrow(/plain relative path/);
    expect(() => guardArgs("a b; rm", org)).toThrow(/plain relative path/);
    expect(guardArgs("out-public", org)[0]).toBe("./out-public");
  });
  let inside: string;
  beforeEach(() => {
    inside = mkdtempSync(join(appDir, "guard-fixture-"));
    mkdirSync(join(inside, "fr"));
  });
  afterEach(() => rmSync(inside, { recursive: true, force: true }));

  it("is red on an export with a sign-in link", async () => {
    writeFileSync(join(inside, "fr/index.html"), '<html><a href="/fr/sign-in">Sign in</a></html>');
    const run = await guard(inside);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/sign-in/i);
  });

  it.each(["9,99 $", "$9.99"])("is red on a page that carries the amount %s", async (amount) => {
    writeFileSync(join(inside, "fr/index.html"), `<html><p>Un dossier : ${amount}</p></html>`);
    expect((await guard(inside)).status).toBe(1);
  });

  it("is green on a clean export", async () => {
    writeFileSync(join(inside, "fr/index.html"), "<html><p>Hello</p></html>");
    expect((await guard(inside)).status).toBe(0);
  });
});

describe("the videos of the exported pages (krizaka-internal#6072)", () => {
  const cdn = "https://cdn.example/sites/verikora/download";
  const page = (...stems: string[]) =>
    stems.map((s) => `<source src="${cdn}/${s}.0412e33b24.webm"/><img src="${cdn}/${s}.5af1f6e714.jpg"/>`).join("");

  it("passes when every video of /fr ends -fr and of /en ends -en, in either theme", () => {
    put("fr/index.html", page("web-binder-fr", "web-binder-light-fr"));
    put("en/index.html", page("web-binder-en", "web-binder-light-en"));
    expect(checkVideoLanguages(dir)).toEqual([]);
  });

  it("names the French clip on the English page and the English clip on the French page", () => {
    put("en/index.html", page("web-binder-fr"));
    put("fr/docs/index.html", page("web-report-en"));
    expect(checkVideoLanguages(dir)).toEqual([
      "video not in the page language in en/index.html: web-binder-fr",
      "video not in the page language in fr/docs/index.html: web-report-en",
    ]);
  });
});

describe("the root page of the export", () => {
  it("is held: an export without index.html is refused", () => {
    cleanExport();
    rmSync(join(dir, "index.html"));
    expect(checkRoutes(dir)).toEqual(["missing public route: /"]);
  });
});

describe("the files a search engine and a shared link read", () => {
  it("the export keeps its robots, sitemap, picture and llms.txt", () => {
    cleanExport();
    expect(checkSharedFiles(dir)).toEqual([]);
    for (const file of ["robots.txt", "sitemap.xml", "og.png", "llms.txt"]) {
      rmSync(join(dir, file));
      expect(checkSharedFiles(dir)).toContain(`missing or empty file of the export: ${file}`);
      put(file, "");
      expect(checkSharedFiles(dir)).toContain(`missing or empty file of the export: ${file}`);
      cleanExport();
    }
  });

  it("the sitemap lists every public route in both languages", () => {
    cleanExport();
    put("sitemap.xml", sitemapOf(PUBLIC_ROUTES.filter((route) => route !== "/fr/docs")));
    expect(checkSharedFiles(dir)).toEqual(["sitemap.xml does not list /fr/docs"]);
  });

  it("a shared picture must exist", () => {
    cleanExport();
    expect(checkSharedPicture(dir)).toEqual([]);
    rmSync(join(dir, "og.png"));
    expect(checkSharedPicture(dir)).toContain("og:image is not a file of the export in en/index.html: /og.png");
  });
});
