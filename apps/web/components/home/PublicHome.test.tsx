// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import * as home from "@/lib/public-home";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import { PublicHome } from "./PublicHome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALES = ["fr", "en"] as const;
type Locale = (typeof LOCALES)[number];
const WORDS = { fr, en };
/** The validated words (krizaka-internal#8652). */
const HERO = {
  fr: {
    title: "Avant de signer.",
    paying: "Avant de payer.",
    lead: "Verikora lit votre contrat, votre facture ou votre bail, et vous montre la phrase à revoir.",
    audience: "Pour les travailleurs autonomes et les petites entreprises du Québec.",
  },
  en: {
    title: "Before you sign.",
    paying: "Before you pay.",
    lead: "Verikora reads your contract, your invoice or your lease, and shows you the sentence to look at again.",
    audience: "For freelancers and small businesses in Québec.",
  },
} as const;

const page = (locale: Locale) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<PublicHome locale={locale} />);
  return host;
};
const textOf = (node: Element | null) => (node?.textContent ?? "").replaceAll(/\s+/g, " ").trim();

/** jsdom measures nothing: the tabs' sliding line only needs the observer to exist. */
class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let root: Root | undefined;
const mount = async (locale: Locale) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host);
    root.render(<PublicHome locale={locale} />);
  });
  return host;
};
const openTab = async (host: HTMLElement, name: string) => {
  const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === name);
  await act(async () => tab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
};

beforeAll(() => vi.stubGlobal("ResizeObserver", NoResize));
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe.each(LOCALES)("the validated home, in %s (krizaka-internal#8652)", (locale) => {
  it("the hero speaks to freelancers and small businesses", () => {
    const host = page(locale);
    const status = textOf(host.querySelector('[data-testid="hero-status"]'));
    expect(textOf(host.querySelector("h1"))).toBe(HERO[locale].title);
    expect(textOf(host.querySelector(".kz-hero"))).toContain(HERO[locale].lead);
    expect(status).toBe(`${WORDS[locale].landing.status.development} ${HERO[locale].audience}`);
  });

  it("the sections come in the order of the mockup", () => {
    const html = page(locale).innerHTML;
    const at = ["<h1", 'id="bail"', 'id="proof"', 'id="limites"', 'id="documents"', 'id="contact"'].map((s) =>
      html.indexOf(s),
    );
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(page(locale).querySelectorAll("h1")).toHaveLength(1);
    expect(page(locale).querySelectorAll("h2")).toHaveLength(3);
  });

  it("a tab shows its run and ends the title", async () => {
    const host = await mount(locale);
    const words = WORDS[locale].publicHome.examples;
    for (const example of home.homeReading(locale).examples) {
      await openTab(host, words[example.id].tab);
      const panel = host.querySelector('[role="tabpanel"][data-state="active"]');
      const quotes = example.findings.flatMap((f) => f.quote ?? []);
      expect([...(panel?.querySelectorAll("mark") ?? [])].map((m) => m.textContent)).toEqual(quotes);
      expect(textOf(panel)).toContain(`${example.count} `);
      for (const f of example.findings) {
        for (const said of [f.title, f.text, f.reference]) {
          expect(textOf(panel)).toContain(said);
        }
      }
      expect(textOf(host.querySelector("h1"))).toBe(
        example.id === "invoice" ? HERO[locale].paying : HERO[locale].title,
      );
      expect(textOf(host.querySelector("#proof figcaption"))).toContain("2026");
    }
  });

  it("the limits give each ruleset's number, what it checks and what it does not", () => {
    const limits = textOf(page(locale).querySelector("section:has(#limites)"));
    const { limits: words } = WORDS[locale].publicHome;
    for (const { id, total } of home.homeReading(locale).examples) {
      for (const said of [String(total), words[id].label, words[id].does, words[id].doesNot]) {
        expect(limits).toContain(said);
      }
    }
  });

  it("the review sentence follows the rulesets' state", () => {
    const { limits, legalAdvice } = WORDS[locale].publicHome;
    expect(textOf(page(locale))).toContain(`${limits.unreviewed} ${legalAdvice}`);
    const reading = home.homeReading(locale);
    vi.spyOn(home, "homeReading").mockReturnValue({ ...reading, awaitsReview: false });
    expect(textOf(page(locale))).not.toContain(limits.unreviewed);
    expect(textOf(page(locale))).toContain(legalAdvice);
  });

  it("the home shows no price, no code link, no command and no sign-up", async () => {
    const host = await mount(locale);
    for (const { tab } of Object.values(WORDS[locale].publicHome.examples)) {
      await openTab(host, tab);
      const own = host.cloneNode(true) as HTMLElement;
      // The amounts quoted from a fictional document are no price of the product.
      for (const given of own.querySelectorAll(".kz-pair-given")) {
        given.remove();
      }
      expect(textOf(own)).not.toMatch(/\$|\bdollars?\b|\bCAD\b/i);
      expect(own.querySelector("code, pre, kbd")).toBeNull();
      for (const link of own.querySelectorAll("a")) {
        expect(link.getAttribute("href")).not.toMatch(/github|gitlab|npmjs|sign-(up|in)|\/app\b/);
      }
    }
  });

  it("the one action is the contact form, in the hero and the closing", () => {
    const form = `https://www.krizaka.com/${locale}/contact?topic=business&product=verikora&source=`;
    const links = [...page(locale).querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      `${form}verikora-home-hero`,
      `${form}verikora-home-closing`,
    ]);
  });

  it("shows no picture and no video", () => {
    expect(page(locale).querySelector("img, video, picture")).toBeNull();
  });
});

describe("reduced motion", () => {
  it("reduced motion draws the highlights at once", async () => {
    const host = await mount("fr");
    await openTab(host, fr.publicHome.examples.lease.tab);
    // The passages are marked in the page itself: the drawing is only the library's animation, which the setting removes.
    expect(host.querySelectorAll("#proof mark").length).toBeGreaterThan(0);
    const css = readFileSync(createRequire(import.meta.url).resolve("@krizaka/ui/beta.css"), "utf8");
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.kz-pair\b[^{]*\{[^}]*animation: none !important/);
    expect(readFileSync(join(__dirname, "../../app/[locale]/page.tsx"), "utf8")).toContain("@krizaka/ui/beta.css");
    for (const file of ["PublicHome.tsx", "HomeOpening.tsx", "HomeLimits.tsx"]) {
      expect(readFileSync(join(__dirname, file), "utf8")).not.toMatch(/animate-|transition/);
    }
  });
});
