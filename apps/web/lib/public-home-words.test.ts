import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

const ROOT = join(__dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const words = (o: unknown): string[] =>
  typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(words) : [];

describe("the home is the validated page, built from data (krizaka-internal#8652)", () => {
  const page = read("app/[locale]/page.tsx");
  const home = read("components/home/PublicHome.tsx");

  it("holds no address: the way in is the contact form of krizaka.com (the org's builder), sign-in is the bar's", () => {
    expect(page).toMatch(/<PublicHome\b/);
    expect(home).toContain('contactHref(source, locale, "business")');
    expect(`${page}${home}`).not.toMatch(/https?:\/\/|HeroActions|signIn\b/);
  });

  it("types no product name where the page is built: the catalogue says it", () => {
    for (const source of [page, home, read("lib/public-home.ts")]) {
      expect(source.replaceAll(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/Verikora|Sovkora|Folioviv/);
    }
  });

  it("keeps the quiet register: no counter, no glow, no drawn frame, the status in the hero", () => {
    expect(home).not.toMatch(/NumberTicker|GlowCard|Sparkle|shimmer|DeviceFrame|LandingPage/);
    expect(page).toContain('<main id="content" data-landing>');
    expect(home).toContain('data-testid="hero-status"');
  });
});

describe("plain words, in both languages", () => {
  for (const [name, d] of [
    ["en", en],
    ["fr", fr],
  ] as const) {
    const copy = words([d.landing, d.publicHome, d.meta, d.chrome, d.privacy, d.console.signIn]);
    it(`${name}: no em dash, no « AI-powered » hype in the public copy`, () => {
      expect(copy.filter((w) => /—/.test(w))).toEqual([]);
      expect(
        copy.filter((w) =>
          /ai-powered|powered by ai|alimenté par l'ia|propulsé par l'ia|magique|magic|révolution|revolution/i.test(w),
        ),
      ).toEqual([]);
    });
    it(`${name}: Verikora is the subject; Sovkora, the engine, is not named on the home`, () => {
      expect(words([d.landing, d.publicHome]).filter((w) => /sovkora/i.test(w))).toEqual([]);
    });
    it(`${name}: the app says Checks, with the engine in small print`, () => {
      expect(d.console.document.checks).not.toMatch(/Sovkora/);
      expect(d.console.document.checksLead).toMatch(/Sovkora/);
    });
  }
});

describe("the home types nothing a recorded run says", () => {
  it("names no rule in the page or in what it reads", () => {
    for (const file of ["lib/public-home.ts", "components/home/PublicHome.tsx", "components/home/HomeOpening.tsx"]) {
      expect(read(file)).not.toMatch(/QC-[A-Z]+-\d+/);
    }
  });

  it("promises no compliance and no date, and keeps the vouvoiement", () => {
    for (const line of words([fr.publicHome, en.publicHome])) {
      expect(line).not.toMatch(/conforme|compliant|garantit|guarantee|\b20\d\d\b|\btu\b|\bton\b|\bta\b/i);
    }
  });
});
