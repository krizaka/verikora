import { afterEach, describe, expect, it, vi } from "vitest";

import { PUBLIC_ROUTES } from "./routes.mjs";

/** What the public target changes in the one-line differences (krizaka-internal#4148): no API section, no terms, no download, no notice. */
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function underTarget(target: string) {
  vi.stubEnv("NEXT_PUBLIC_BUILD_TARGET", target);
  vi.resetModules();
  const [{ docsSections }, { isListed }] = await Promise.all([import("../docs"), import("../listed")]);
  return { docsSections, isListed };
}

describe("the public target", () => {
  it("drops the API section of the docs and the terms and download pages", async () => {
    const { docsSections, isListed } = await underTarget("public");
    expect(docsSections()).toEqual(["check", "data"]);
    expect(isListed("terms")).toBe(false);
    expect(isListed("download")).toBe(false);
  });

  it("lists exactly the exported routes in the sitemap of the public target", async () => {
    vi.stubEnv("NEXT_PUBLIC_BUILD_TARGET", "public");
    const { default: sitemap } = await import("../../app/sitemap");
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url).sort();
    expect(urls).toEqual(PUBLIC_ROUTES.map((route) => `https://www.verikora.com${route}/`).sort());
    for (const entry of entries) {
      expect(entry.lastModified).toBeUndefined();
      for (const alternate of Object.values(entry.alternates?.languages ?? {})) expect(urls).toContain(alternate);
    }
  });

  it("serves a robots.txt and an llms.txt true for the static export", async () => {
    vi.stubEnv("NEXT_PUBLIC_BUILD_TARGET", "public");
    const [{ default: robots }, { CRAWLERS, llmsText }] = await Promise.all([
      import("../../app/robots"),
      import("../seo"),
    ]);
    expect(robots().rules).toEqual(["*", ...CRAWLERS].map((userAgent) => ({ userAgent, allow: "/" })));
    expect(robots().sitemap).toBe("https://www.verikora.com/sitemap.xml");
    expect(llmsText()).not.toContain("/api/");
  });

  it("leaves the dev app as it was", async () => {
    const { docsSections, isListed } = await underTarget("");
    expect(docsSections()).toEqual(["check", "api", "data"]);
    expect(isListed("terms")).toBe(true);
  });
});
