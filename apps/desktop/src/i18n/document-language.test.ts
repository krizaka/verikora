// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

const STORAGE_KEY = "verikora.locale";

describe("the document's lang follows the app's language (WCAG 3.1.1)", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.documentElement.lang = "";
  });

  it("sets lang at start from the stored language", async () => {
    localStorage.setItem(STORAGE_KEY, "en");
    await import("./index");
    expect(document.documentElement.lang).toBe("en");
  });

  it("sets lang at start from the system language when nothing is stored", async () => {
    await import("./index");
    expect(document.documentElement.lang).toBe(navigator.language.startsWith("en") ? "en" : "fr");
  });

  it("sets lang on every language change", async () => {
    const { rememberLocale } = await import("./index");
    rememberLocale("en");
    expect(document.documentElement.lang).toBe("en");
    rememberLocale("fr");
    expect(document.documentElement.lang).toBe("fr");
  });

  it("keeps the static lang of index.html on the default locale", async () => {
    const { i18n } = await import("./index");
    const html = readFileSync(join(import.meta.dirname, "../../index.html"), "utf8");
    expect(/<html[^>]*\slang="([^"]+)"/.exec(html)?.[1]).toBe(i18n.defaultLocale);
  });
});
