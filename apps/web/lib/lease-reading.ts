import { z } from "zod";

import manifest from "../content/lease-reading.json";
import type { Locale } from "./i18n";

/**
 * The three-minute reading of the sample lease, landlord side (verikora#4814): recorded by `scripts/record-landlord-demo.mjs`
 * from the journey's steps, one film per page language with its English and French captions (WebVTT). The page reads only
 * `content/lease-reading.json`; never a typed URL. It is not a download-page clip (`app-videos.ts`): the org's app-videos
 * workflow keeps clips to 30 s without captions, this reading lasts about three minutes.
 */
export const READING_LIMITS = { minSeconds: 150, maxSeconds: 210 } as const;

const hashed = (ext: string) =>
  z.string().regex(new RegExp(String.raw`^sites/verikora/demo/[a-z0-9-]+\.[0-9a-f]{10}(\.[a-z]{2})?\.${ext}$`));

const leaseReading = z.object({
  locale: z.enum(["en", "fr"]),
  seconds: z.number().min(READING_LIMITS.minSeconds).max(READING_LIMITS.maxSeconds),
  capturedAt: z.string().datetime(),
  files: z.object({ webm: hashed("webm"), mp4: hashed("mp4"), poster: hashed("jpg") }).strict(),
  captions: z.object({ en: hashed("vtt"), fr: hashed("vtt") }).strict(),
});

export type LeaseReading = z.infer<typeof leaseReading>;

const leaseReadings = z.object({ cdn: z.string().url(), readings: z.array(leaseReading) });

export const parseLeaseReadings = (raw: unknown) => leaseReadings.parse(raw);

const PUBLISHED = parseLeaseReadings(manifest);

/** The reading in the page's language: none until one is recorded and published (the page then shows nothing). */
export const leaseReadingFor = (
  locale: Locale,
  readings: readonly LeaseReading[] = PUBLISHED.readings,
): LeaseReading | undefined => readings.find((r) => r.locale === locale);

/** A file of the manifest as an address of the media CDN. */
export const leaseReadingUrl = (path: string): string => `${PUBLISHED.cdn}/${path}`;
