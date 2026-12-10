import { z } from "zod";

import rawManifest from "../content/app-videos.json";
import frames from "../content/video-frames.json";
import type { Locale } from "./i18n";

/**
 * The videos of the download page: recorded by the e2e tests (krizaka/.github#315, the `app-videos` workflow), uploaded to Bunny,
 * listed in `content/app-videos.json` by an automated pull request. The page reads only this list; never a typed URL.
 */
export interface AppVideo {
  platform: string;
  flow: string;
  seconds: number;
  capturedAt: string;
  /** The recording's own size in pixels (ffprobe of the file): the box takes this ratio, so the clip fills it with no bars (#6146). */
  width: number;
  height: number;
  files: { webm: string; mp4: string; poster: string };
}

const manifestSchema = z.object({
  product: z.string().optional(),
  cdn: z.string(),
  videos: z.array(
    z.object({
      platform: z.string(),
      flow: z.string(),
      seconds: z.number(),
      capturedAt: z.string(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      files: z.object({ webm: z.string(), mp4: z.string(), poster: z.string() }),
    }),
  ),
});

/** The manifest, parsed once at the edge: a clip with no width or height fails the build (#6146). */
export const parseManifest = (data: unknown) => manifestSchema.parse(data);

const manifest = parseManifest(rawManifest);
export const APP_VIDEOS: readonly AppVideo[] = manifest.videos;

/** The shape a clip is shown in: its own recorded size, never its platform's default frame. */
export const shapeOf = (v: Pick<AppVideo, "width" | "height">): { width: number; height: number } => ({
  width: v.width,
  height: v.height,
});

/** A video older than this is stale: the daily watch `.github/workflows/stale-videos.yml` raises the alert `stale-videos/verikora`, so the recording job is looked at (#315, krizaka-internal#3626). Never a test that reads the clock. */
// @fixed: the guard of krizaka/.github#315 — a recording older than two weeks means the e2e job stopped publishing
export const MAX_AGE_DAYS = 14;

/** The id of a video in the messages (`download.videos.items.<id>`). */
export const videoId = (v: Pick<AppVideo, "platform" | "flow">): string => `${v.platform}-${v.flow}`;

/** A file of the manifest as an address of the media CDN. */
export const videoUrl = (path: string): string => `${manifest.cdn}/${path}`;

/** The videos recorded more than MAX_AGE_DAYS before `now`. */
export const staleVideos = (now: Date, videos: readonly AppVideo[] = APP_VIDEOS): AppVideo[] => {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - MAX_AGE_DAYS);
  return videos.filter((v) => new Date(v.capturedAt) < cutoff);
};

/** The frame of each kind of screen (`content/video-frames.json`, also read by `scripts/film-trim.mjs`): a clip must have its frame's aspect ratio. */
export const FRAMES = frames.frames;
export type FrameName = keyof typeof FRAMES;

/** The frame a platform's clips are shown in. A platform the map does not know has no frame, so no clip: never another platform's shape (#1968). */
export const frameOf = (platform: string): (typeof FRAMES)[FrameName] | undefined => {
  const name = (frames.platforms as Record<string, FrameName | undefined>)[platform];
  return name ? FRAMES[name] : undefined;
};

/** A clip is recorded once per page language: its flow ends with `-en` or `-fr` (`web-binder-en`), the words are shared (`web-binder`). */
const LOCALE_SUFFIX = /-(en|fr)$/;

/** The language of a clip, read from its flow; undefined for a clip that does not say (the guard refuses it). */
export const localeOf = (v: Pick<AppVideo, "flow">): Locale | undefined =>
  LOCALE_SUFFIX.exec(v.flow)?.[1] as Locale | undefined;

/** The themes a clip is recorded in; a clip says `light` in its flow (`binder-light-en`), any other clip is the dark one. */
export const CLIP_THEMES = ["dark", "light"] as const;
export type ClipTheme = (typeof CLIP_THEMES)[number];
const LIGHT_MARK = /-light(?=-(?:en|fr)$)/;

/** The theme a clip was recorded in, read from its flow. */
export const themeOf = (v: Pick<AppVideo, "flow">): ClipTheme => (LIGHT_MARK.test(v.flow) ? "light" : "dark");

/** The id of a clip's words in the messages: its id without the theme and the language (both themes share the words). */
export const wordsId = (v: Pick<AppVideo, "platform" | "flow">): string =>
  videoId(v)
    .replace(LOCALE_SUFFIX, "")
    .replace(/-light$/, "");

/** The clips of one page language (the /en page never shows a French recording, #1968). */
export const videosFor = (locale: Locale, videos: readonly AppVideo[] = APP_VIDEOS): AppVideo[] =>
  videos.filter((v) => localeOf(v) === locale && frameOf(v.platform) !== undefined);
