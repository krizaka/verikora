import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HERO } from "@/content/recorded-runs/samples.mjs";
import * as landing from "@/lib/landing";
import { homeReading } from "@/lib/public-home";
import { recordedRun } from "@/lib/recorded-runs";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import { PublicHome } from "./PublicHome";

const LOCALES = ["fr", "en"] as const;
const WORDS = { fr, en };
const render = (locale: "fr" | "en") => renderToStaticMarkup(<PublicHome locale={locale} />);
/** The page's text, as a visitor reads it: no tag, the entities read. */
const textOf = (html: string) =>
  html
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
/** The one limit the home states: the founder's words (krizaka-internal#8169), written out. */
const ONE_LIMIT = {
  fr: "Verikora ne remplace pas l’avis juridique d’un avocat.",
  en: "Verikora does not replace a lawyer’s legal advice.",
} as const;
/** What the old block said: its title, the missing features, the ruleset's sentence. */
const OLD_LIMITS = {
  fr: /ce qu’il ne fait pas|il ne décide pas|clauses particulières|signé par les deux parties|ne gère pas l’immeuble|logiciel de gestion|attendent la revue/i,
  en: /what it does not do|does not decide|special clauses|both sides signed|does not manage the building|management software|await a lawyer/i,
} as const;
const linksOf = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1] ?? "");

describe.each(LOCALES)("the validated home, in %s (krizaka-internal#8082)", (locale) => {
  it("the home's sections come in the order of the boards", () => {
    const html = render(locale);
    const at = ["<h1", 'id="proof"', 'id="bail"', 'id="documents"', 'id="limites"', 'id="contact"'].map((s) =>
      html.indexOf(s),
    );
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.match(/<h2/g)).toHaveLength(3);
  });

  it("states one limit, the lawyer's advice, and lists no missing feature", () => {
    const text = textOf(render(locale));
    expect(text.split(ONE_LIMIT[locale])).toHaveLength(2);
    expect(text).not.toMatch(OLD_LIMITS[locale]);
    expect(WORDS[locale].publicHome).not.toHaveProperty("limits");
  });

  it("the old address #limites lands on that sentence, clear of the bar", () => {
    const [, attributes, sentence] = /<p ([^>]*id="limites"[^>]*)>([^<]*)<\/p>/.exec(render(locale)) ?? [];
    expect(sentence).toBe(ONE_LIMIT[locale]);
    expect(attributes).toContain("scroll-mt-(--kz-anchor-offset)");
  });

  it("the sentence is a line of the page: no section, no title and no band of its own", () => {
    const html = render(locale);
    const between = html.slice(html.indexOf('id="documents"'), html.indexOf('id="limites"'));
    expect(between).not.toMatch(/<\/?section\b|<h2/);
  });

  it("the home shows no price, no code link, no command and no sign-up", () => {
    const html = render(locale);
    // The rent is quoted from the lease: it is no price of the product.
    const own = homeReading(locale).lines.reduce((text, line) => text.replaceAll(line, ""), textOf(html));
    expect(own).not.toMatch(/\$|\bdollars?\b|\bCAD\b/i);
    expect(html).not.toMatch(/<(code|pre|kbd)\b/);
    for (const href of linksOf(html)) {
      expect(href).not.toMatch(/github|gitlab|npmjs|sign-(up|in)|\/app\b/);
    }
  });

  it("the hero shows the recorded clause and its finding", () => {
    const run = recordedRun(HERO.run as "landlord");
    const finding = run.report.findings.find((f) => f.ruleId === HERO.rule);
    const html = render(locale);
    const figure = textOf(html.slice(html.indexOf('id="proof"'), html.indexOf("</figure>")));
    expect(figure).toContain(finding?.evidenceSpan?.quote);
    expect(figure).toContain(WORDS[locale].run.verdicts.FAIL);
    expect(figure).toContain(homeReading(locale).hero.title);
    expect(figure).toContain(finding?.citation);
  });

  it("the one action is the contact form, in the hero and the closing", () => {
    const html = render(locale);
    const form = `https://www.krizaka.com/${locale}/contact?topic=business&amp;product=verikora&amp;source=`;
    expect(linksOf(html)).toEqual([`${form}verikora-home-hero`, `${form}verikora-home-closing`]);
    expect(textOf(html).split(WORDS[locale].publicHome.contact)).toHaveLength(3);
  });

  it("says its state in the hero, with the words of the status", () => {
    const html = render(locale);
    expect(html).toMatch(/<p[^>]*data-testid="hero-status"/);
    expect(textOf(html).split(WORDS[locale].landing.status.development)).toHaveLength(3);
  });

  it("shows no picture and no empty frame: the recordings come with their own slice", () => {
    expect(render(locale)).not.toMatch(/<(img|video|picture)\b|role="status"/);
  });
});

describe("the lawyer's sentence", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(LOCALES)("the lawyer's sentence follows the ruleset (%s)", (locale) => {
    const { pair } = WORDS[locale].publicHome;
    const awaiting = textOf(render(locale));
    expect(awaiting).toContain(pair.lawyer);
    expect(awaiting).toContain(ONE_LIMIT[locale]);
    vi.spyOn(landing, "awaitsLawyerReview").mockReturnValue(false);
    const reviewed = textOf(render(locale));
    expect(reviewed).not.toContain(pair.lawyer);
    expect(reviewed).toContain(ONE_LIMIT[locale]);
  });
});
