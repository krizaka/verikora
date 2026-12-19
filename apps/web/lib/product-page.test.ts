import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, expectTypeOf, it } from "vitest";

import en from "@/messages/site/en.json";
import fr from "@/messages/site/fr.json";

import {
  clauseLines,
  leaseLines,
  overBudget,
  pageWords,
  parseTemplate,
  PRODUCT_PAGE,
  recordedClauseLines,
  sceneFrame,
  sceneMedia,
} from "./product-page";
import { APP_VIDEOS } from "./app-videos";
import { homePageData } from "./product-page-data";
import { MEDIA_REGISTRY } from "./section-media";

const WORDS = { en: en.productPage, fr: fr.productPage } as const;

describe("product page template (krizaka-internal#4692)", () => {
  it("shows the scenes the media registry lists for its role, each with a recording", () => {
    const scenes = sceneMedia("fr");
    expect(scenes.length).toBeGreaterThanOrEqual(2);
    for (const s of scenes) {
      expect(s.poster).toMatch(/^https:/);
      expect(s.webm || s.mp4).toBeTruthy();
    }
  });

  // krizaka-internal#3974: the clips of run 48854012345 are French on /fr, English on /en, and show no CI path.
  it("shows the Mac scene only in a locale whose clip is true (krizaka-internal#6170)", () => {
    const ids = (locale: "en" | "fr") => sceneMedia(locale).map((s) => s.id);
    expect(ids("fr")).toEqual(["web-binder", "web-report", "mac-library"]);
    expect(ids("en")).toEqual(["web-binder", "web-report", "mac-library"]);
    const mac = MEDIA_REGISTRY.media.find((m) => m.id === "mac-library");
    expect(mac?.locales).toEqual(["fr", "en"]);
  });

  it("holds the Mac clip in both languages and both themes, and shows each page its own (krizaka-internal#3974)", () => {
    const macFlows = APP_VIDEOS.filter((v) => v.platform === "mac").map((v) => v.flow);
    expect([...macFlows].sort()).toEqual(["library-en", "library-fr", "library-light-en", "library-light-fr"]);
    const macOf = (locale: "en" | "fr") => sceneMedia(locale).find((s) => s.id === "mac-library")?.video.flow;
    expect(macOf("fr")).toBe("library-fr");
    expect(macOf("en")).toBe("library-en");
  });

  it("has words for every scene it can show, in both languages", () => {
    for (const locale of ["en", "fr"] as const) {
      const scenes: Record<string, unknown> = WORDS[locale].scenes;
      for (const s of sceneMedia(locale)) {
        expect(scenes[s.id], `${locale}:${s.id}`).toBeDefined();
      }
    }
  });

  it("keeps every section within its text budget", () => {
    expect(overBudget(WORDS.fr, PRODUCT_PAGE.budget)).toEqual([]);
    expect(overBudget(WORDS.en, PRODUCT_PAGE.budget)).toEqual([]);
  });

  it("names a section that goes over its budget", () => {
    const long = { ...WORDS.fr, hero: { ...WORDS.fr.hero, title: "un deux trois quatre cinq six sept huit neuf dix" } };
    expect(overBudget(long, PRODUCT_PAGE.budget)).toContain("hero.title");
  });

  it("flags the one lease line that holds the quoted clause", () => {
    const lines = leaseLines("Ligne une.\nLe locataire renonce à son droit.\nLigne trois.", "renonce à son droit");
    expect(lines.filter((l) => l.flagged).map((l) => l.text)).toEqual(["Le locataire renonce à son droit."]);
  });

  it("types no product name where the page is built: the template draws, the data says", () => {
    const files = [join(__dirname, "product-page-data.ts"), join(__dirname, "..", "app", "[locale]", "page.tsx")];
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/Verikora|Sovkora|Folioviv/);
    }
  });
});

describe("product page story and micro-demo (krizaka-internal#4692, iteration 2)", () => {
  it("tells one journey in five steps, in the template's order, each with words in both languages", () => {
    expect(PRODUCT_PAGE.story.steps).toEqual(["arrive", "read", "light", "attach", "decide"]);
    for (const locale of ["en", "fr"] as const) {
      for (const step of PRODUCT_PAGE.story.steps) {
        expect(WORDS[locale].story.steps[step]?.title, `${locale}:${step}`).toBeTruthy();
      }
    }
  });

  it("refuses a story step the stage cannot draw", () => {
    expect(() =>
      parseTemplate({ ...PRODUCT_PAGE, story: { ...PRODUCT_PAGE.story, steps: ["arrive", "dance"] } }),
    ).toThrow();
  });

  it("attaches each lease line to the finding that quotes it, a failed point before a respected one, the most precise quote first", () => {
    const findings = [
      { ruleId: "LANG", verdict: "PASS", quote: "locatrice", citation: "art. 55" },
      { ruleId: "ID", verdict: "PASS", quote: "locatrice Madame", citation: "art. 1895" },
      { ruleId: "WAIVE", verdict: "FAIL", quote: "renonce à son droit", citation: "art. 1936" },
      { ruleId: "NONE", verdict: "FAIL", quote: null, citation: "art. 1896" },
    ];
    const lines = clauseLines("Titre.\nEntre la locatrice Madame Roy.\nLe locataire renonce à son droit.", findings);
    expect(lines.map((l) => l.finding?.ruleId ?? null)).toEqual([null, "ID", "WAIVE"]);
  });

  it("opens the micro-demo on the recorded run's failed clause, with its article", () => {
    const lines = recordedClauseLines();
    const failed = lines.filter((l) => l.finding?.verdict === "FAIL");
    expect(failed).toHaveLength(1);
    expect(failed[0]?.finding?.citation).toMatch(/art\./);
    expect(lines.filter((l) => l.finding).length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the whole page near a hundred and twenty words (scene lines added, krizaka-internal#6171)", () => {
    for (const locale of ["en", "fr"] as const) {
      expect(pageWords(WORDS[locale]), locale).toBeLessThanOrEqual(130);
    }
  });
});

describe("the story does not widen the page (check:overflow, krizaka-internal#4634)", () => {
  it("clips the story's tilted file sideways, without a scroll container", () => {
    const css = readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8");
    expect(css).toMatch(/\.kz-story\s*\{[^}]*overflow-x:\s*clip/);
  });

  it.each(["en", "fr"] as const)("the %s home plays only that language's recordings, in both themes", (locale) => {
    for (const theme of ["dark", "light"] as const) {
      const data = homePageData(locale, { demo: () => "#" }, theme);
      const urls = (data.scenes?.items ?? []).flatMap((s) => [s.poster, s.sources.webm, s.sources.mp4]).filter(Boolean);
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) {
        expect(url, `${locale}/${theme}`).toMatch(new RegExp(`-${locale}\\.[0-9a-f]{10}\\.`));
      }
    }
  });
});

describe("the home says what each scene is and does (krizaka-internal#6171)", () => {
  const links = { demo: () => "#" };

  it.each(["en", "fr"] as const)(
    "gives every %s scene a line and a silent-video alt text for fictional data",
    (locale) => {
      const scenes: Record<string, { line?: string; alt?: string } | undefined> = WORDS[locale].scenes;
      for (const id of ["web-binder", "web-report", "mac-library"]) {
        expect(scenes[id]?.line, `${locale}:${id}.line`).toBeTruthy();
        expect(scenes[id]?.alt, `${locale}:${id}.alt`).toMatch(
          locale === "fr" ? /^Vidéo sans son : .+ Données fictives\.$/ : /^Silent video: .+ Fictional data\.$/,
        );
      }
    },
  );

  it("passes each web scene its alt and the app host from config as its frame title, with no note", () => {
    const byId = Object.fromEntries(homePageData("en", links).scenes.items.map((s) => [s.id, s]));
    expect(byId["web-binder"]?.frameTitle).toBe("www.verikora.com");
    expect(byId["web-report"]?.frameTitle).toBe("www.verikora.com");
    expect(byId["web-binder"]?.alt).toBe(WORDS.en.scenes["web-binder"].alt);
    expect(byId["web-binder"]?.note).toBeUndefined();
  });

  it("frames a Mac recording with its title and its note from the catalogue (the scene is gated today, krizaka-internal#6170)", () => {
    const mac = WORDS.en.scenes["mac-library"];
    expect(sceneFrame("desktop", mac)).toEqual({
      frameTitle: "Verikora for Mac",
      note: { text: "Mac app · in development", icon: "local" },
    });
    expect(sceneFrame("desktop", WORDS.fr.scenes["mac-library"]).note?.text).toBe("App Mac · en développement");
    expect(sceneFrame("phone", mac)).toEqual({});
  });

  it("has one action in the hero, the demo anchor, and the story from md", () => {
    const data = homePageData("fr", links);
    expect(data.hero.secondary).toBeUndefined();
    expect(data.demo.id).toBe("demo");
    expect(data.story.from).toBe("md");
    expectTypeOf(data.demo.id).toEqualTypeOf<string | undefined>();
    expectTypeOf(data.story.from).toEqualTypeOf<"md" | undefined>();
  });

  it("words the hero, nav, demo, limits, story step 1 and meta as the spec's After section", () => {
    expect(fr.productPage.hero.lead).toBe(
      "Pour qui loue au Québec. Chaque constat cite la ligne du bail et l'article.",
    );
    expect(en.productPage.hero.title).toBe("Spot lease clauses to review before sending.");
    expect(en.productPage.hero.lead).toBe("For Québec landlords. Each finding cites its lease line and article.");
    expect(fr.chrome.nav.demo).toBe("Exemple de bail");
    expect(en.chrome.nav.demo).toBe("Sample lease");
    expect(fr.productPage.demo.title).toBe("Choisissez une clause.");
    expect(en.productPage.demo.title).toBe("Pick a clause.");
    expect(fr.productPage.limits.items.files).toBe("Il ne lit que ce que vous lui confiez.");
    expect(en.productPage.limits.items.files).toBe("It reads only what you give it.");
    expect(fr.productPage.story.steps.arrive.title).toBe("Le bail arrive.");
    expect(en.productPage.story.steps.arrive.title).toBe("The lease arrives.");
    expect(fr.meta.description).toBe(
      "Pour qui loue au Québec. Verikora repère les clauses du bail à revoir, avec leur ligne et leur article.",
    );
    expect(en.meta.description).toBe(
      "For Québec landlords. Verikora spots lease clauses to review, with their line and article.",
    );
  });
});
