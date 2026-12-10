import { readFileSync } from "node:fs";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  APP_VIDEOS,
  frameOf,
  FRAMES,
  localeOf,
  parseManifest,
  shapeOf,
  staleVideos,
  themeOf,
  videoId,
  videosFor,
  wordsId,
} from "./app-videos";
import { getDictionary, LOCALES } from "./i18n";

const ROOT = join(__dirname, "..");
const PATH = /^sites\/verikora\/download\/(web|android|ios|mac)-[a-z0-9-]+\.[0-9a-f]{10}\.(webm|mp4|jpg)$/;

describe("the download page's videos (krizaka/.github#315)", () => {
  it("are known to the manifest with a file of each kind, hashed, under the product's download folder", () => {
    expect(APP_VIDEOS.length).toBeGreaterThan(0);
    for (const v of APP_VIDEOS) {
      expect(Object.keys(v.files).sort()).toEqual(["mp4", "poster", "webm"]);
      for (const path of Object.values(v.files)) expect(path, videoId(v)).toMatch(PATH);
      expect(v.seconds, videoId(v)).toBeLessThanOrEqual(30);
    }
  });

  it("names only Bunny layout v2 (ADR-014): the manifest is the media root and no path starts with the legacy site/ or products/", () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, "content/app-videos.json"), "utf8")) as { cdn: string };
    expect(manifest.cdn).toBe("https://krizaka-assets.b-cdn.net");
    for (const v of APP_VIDEOS)
      for (const path of Object.values(v.files)) expect(path).not.toMatch(/^(site|products)\//);
  });

  it.each(LOCALES)(
    "each video has its words in %s (the words may come first: the automated manifest pull request must pass)",
    (locale) => {
      const items = getDictionary(locale).download.videos.items as Record<string, { name: string; body: string }>;
      const ids = APP_VIDEOS.map(wordsId);
      for (const id of ids) {
        expect(items[id], `${locale}: ${id}`).toBeDefined();
        expect(items[id]?.name).not.toBe("");
        expect(items[id]?.body).not.toBe("");
      }
    },
  );

  // verikora#1968: the Mac clip was shown in a phone frame, and French recordings on /en.
  it("every clip says its language (its flow ends with -en or -fr) and has a frame: nothing falls back to another platform's shape", () => {
    for (const v of APP_VIDEOS) {
      expect(localeOf(v), `${videoId(v)} has no -en/-fr suffix`).toBeDefined();
      expect(frameOf(v.platform), `${v.platform} has no frame in content/video-frames.json`).toBeDefined();
    }
  });

  it("the Mac and the web are framed as a desktop (16:10), a phone as a phone: a Mac clip is never in a phone frame", () => {
    expect(frameOf("mac")).toEqual(FRAMES.desktop);
    expect(frameOf("web")).toEqual(FRAMES.desktop);
    expect(frameOf("android")).toEqual(FRAMES.phone);
    expect(FRAMES.desktop.width).toBeGreaterThan(FRAMES.desktop.height);
    expect(FRAMES.phone.height).toBeGreaterThan(FRAMES.phone.width);
    expect(frameOf("tv")).toBeUndefined();
  });

  // verikora#6072: the light home must play a light app recording, so every web flow is recorded in both themes, in each language.
  it.each(LOCALES)("every web flow of the manifest has a dark and a light recording in %s", (locale) => {
    const web = APP_VIDEOS.filter((v) => v.platform === "web" && localeOf(v) === locale);
    const words = new Set(web.map(wordsId));
    expect(words.size).toBeGreaterThan(0);
    for (const id of words) {
      const themes = web.filter((v) => wordsId(v) === id).map(themeOf);
      expect(themes.sort(), `${locale}: ${id}`).toEqual(["dark", "light"]);
    }
  });

  it.each(LOCALES)("%s shows only its own language's clips", (locale) => {
    const shown = videosFor(locale);
    for (const v of shown) {
      expect(localeOf(v)).toBe(locale);
    }
    expect(
      videosFor(locale, [
        { ...APP_VIDEOS[0]!, flow: "binder-en" },
        { ...APP_VIDEOS[0]!, flow: "binder-fr" },
      ]).map((v) => localeOf(v)),
    ).toEqual([locale]);
  });

  it("no iOS clip exists until an iOS flow does (the iPhone card never shows another platform's film)", () => {
    const flows = existsSync(join(ROOT, "../mobile")) ? readdirSync(join(ROOT, "../mobile/.maestro-showcase")) : [];
    const hasIosFlow = flows.some((f) => f.startsWith("ios-"));
    if (!hasIosFlow) {
      expect(APP_VIDEOS.filter((v) => v.platform === "ios")).toEqual([]);
    }
  });

  it("the page reads the manifest only: no address of a video is typed in it", () => {
    const page = readFileSync(join(ROOT, "app/[locale]/download/page.tsx"), "utf8");
    expect(page).toContain("videosFor");
    expect(page).not.toMatch(/b-cdn|(?:site|sites)\/|products\/verikora|\.(mp4|webm|jpg)["'`]/);
  });

  it("staleVideos tells a fresh recording from an old one", () => {
    const now = new Date("2026-11-20T00:00:00Z");
    const v = (capturedAt: string) => ({
      platform: "web",
      flow: "x",
      seconds: 5,
      width: 720,
      height: 450,
      capturedAt,
      files: { webm: "", mp4: "", poster: "" },
    });
    expect(staleVideos(now, [v("2026-11-07T00:00:01Z")])).toEqual([]);
    expect(staleVideos(now, [v("2026-11-05T00:00:00Z")])).toHaveLength(1);
  });

  it("the page says nothing of stores or availability beyond the platform cards", () => {
    for (const locale of LOCALES) {
      const { title, lead, play, recorded, seconds } = getDictionary(locale).download.videos;
      expect([title, lead, play, recorded, seconds].join(" ")).not.toMatch(
        /App Store|Google Play|TestFlight|disponible|available/i,
      );
    }
  });

  it("a clip's theme is read from its flow (`binder-light-en` is light, `binder-en` is dark); the words id has neither theme nor language", () => {
    const v = (flow: string) => ({ platform: "web", flow });
    expect(themeOf(v("binder-en"))).toBe("dark");
    expect(themeOf(v("binder-light-fr"))).toBe("light");
    expect(wordsId(v("binder-light-fr"))).toBe("web-binder");
    expect(wordsId(v("binder-fr"))).toBe("web-binder");
  });

  it("every web clip of the manifest that exists in one theme is paired with the other, in the same language", () => {
    const web = APP_VIDEOS.filter((c) => c.platform === "web");
    const key = (c: (typeof web)[number]) => `${wordsId(c)}:${localeOf(c)}`;
    const lights = new Set(web.filter((c) => themeOf(c) === "light").map(key));
    const darks = new Set(web.filter((c) => themeOf(c) === "dark").map(key));
    for (const k of lights) {
      expect(darks.has(k), `${k} has a light clip and no dark one`).toBe(true);
    }
  });

  // verikora#6146: a clip is shown in the shape it was recorded in, so it fills its frame with no side bars.
  describe("each clip carries its own width and height", () => {
    it("the manifest gives every clip a positive whole width and height", () => {
      for (const v of APP_VIDEOS) {
        expect(Number.isInteger(v.width) && v.width > 0, `${videoId(v)} width`).toBe(true);
        expect(Number.isInteger(v.height) && v.height > 0, `${videoId(v)} height`).toBe(true);
      }
    });

    it("refuses a manifest whose clip has no width or no height", () => {
      const { width: _w, ...noWidth } = APP_VIDEOS[0]!;
      const { height: _h, ...noHeight } = APP_VIDEOS[0]!;
      expect(() => parseManifest({ cdn: "https://x", videos: [noWidth] })).toThrow(/width/);
      expect(() => parseManifest({ cdn: "https://x", videos: [noHeight] })).toThrow(/height/);
      expect(() => parseManifest({ cdn: "https://x", videos: [{ ...APP_VIDEOS[0]!, width: 0 }] })).toThrow(/width/);
    });

    it("shows a clip in its own ratio, even when it differs from the platform's default frame", () => {
      const odd = { ...APP_VIDEOS[0]!, platform: "web", width: 1000, height: 400 };
      expect(shapeOf(odd)).toEqual({ width: 1000, height: 400 });
      expect(shapeOf(odd)).not.toEqual(frameOf("web"));
    });
  });
});
