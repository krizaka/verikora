import { z } from "zod";

import { revisionSignals } from "./forensics-revisions";
import { pdfSignal } from "./forensics-signal";
import type { Signal } from "./index";

/**
 * Document forensics, slice 1 (krizaka-internal#6): what the bytes of a PDF say about how it was made. Pure functions, no I/O,
 * no model. Everything here is a signal read from the file, never a verdict and never a score (ADR-0014): a report says « inconsistency found », it does not
 * say the document is false. Font, typography and payroll maths are the next slices; nothing of them is claimed here.
 */
export const ANOMALY_KINDS = ["incremental-update", "producer-changed", "producer-mismatch", "font-mismatch"] as const;
export const anomalyKind = z.enum(ANOMALY_KINDS);
export type AnomalyKind = z.infer<typeof anomalyKind>;

/**
 * The three levels of ADR-0014, in words, never a number: what was seen, what is unusual, what two facts of the file contradict.
 * No score, no total, no sort across documents. Only a contradiction between two facts of the file may be `inconsistent`.
 */
export const SIGNAL_LEVELS = ["observed", "unusual", "inconsistent"] as const;
export const signalLevel = z.enum(SIGNAL_LEVELS);
export type SignalLevel = z.infer<typeof signalLevel>;

export const boundingBox = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });

export const anomaly = z.object({
  kind: anomalyKind,
  level: signalLevel,
  /** 1-based page, or null when the finding is about the whole file. */
  page: z.number().int().positive().nullable(),
  /** Where it is on the page, null when it is about the whole file (the font slice fills it). */
  bbox: boundingBox.nullable(),
  evidence: z.string().min(1),
});
export type Anomaly = z.infer<typeof anomaly>;

export const fraudReport = z.object({
  anomalies: z.array(anomaly),
  revisions: z.number().int().min(1),
  producer: z.string().nullable(),
  /** The signals of ADR-0014 read from the file (`PDF-REV-002`, `PDF-META-005`, then `PDF-LAYER-001` and `PDF-FONT-002` from the text runs), each with its evidence and no value of the document. */
  signals: z.array(z.custom<Signal>()),
});
export type FraudReport = z.infer<typeof fraudReport>;

export type ForensicsDocumentKind = "payroll" | "other";
export interface ForensicsOptions {
  /** What the document claims to be. A producer is only judged against a kind that has an expected origin. */
  documentKind?: ForensicsDocumentKind;
}

export class NotAPdfError extends Error {
  constructor() {
    super("The file is not a PDF: no revision can be read.");
    this.name = "NotAPdfError";
  }
}

/** Consumer editors: software a person uses on a file, not what a payroll processor prints. Lowercase fragments. */
export const CONSUMER_EDITORS = [
  "canva",
  "photoshop",
  "ilovepdf",
  "sejda",
  "smallpdf",
  "pdfescape",
  "soda pdf",
  "sodapdf",
  "pdf24",
  "pdfcandy",
  "pdffiller",
  "pdf-xchange editor",
] as const;
/** Payroll processors whose files are expected on a pay stub. Lowercase fragments. */
export const PAYROLL_PROCESSORS = [
  "adp",
  "ceridian",
  "dayforce",
  "desjardins",
  "workday",
  "payworks",
  "nethris",
  "ukg",
  "paycor",
] as const;

/** The level of each kind of signal. None contradicts two facts of the file on its own, so none is above `unusual`. */
const LEVEL_OF = {
  "incremental-update": "unusual",
  "incremental-update-signed": "observed",
  "producer-changed": "unusual",
  "producer-mismatch": "unusual",
} as const satisfies Record<string, SignalLevel>;

const latin1 = (bytes: Uint8Array): string => new TextDecoder("latin1").decode(bytes);

function unescapeLiteral(raw: string): string {
  return raw.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_m, c: string) => {
    if (/^[0-7]+$/.test(c)) return String.fromCodePoint(Number.parseInt(c, 8));
    return ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[c] ?? c;
  });
}

function decodeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  const padded = clean.length % 2 ? `${clean}0` : clean;
  const bytes = Array.from({ length: padded.length / 2 }, (_, i) =>
    Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16),
  );
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2)
      out += String.fromCodePoint(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
    return out;
  }
  return String.fromCodePoint(...bytes);
}

/** Every value given to a name like /Producer, in file order (an incremental update appends its own after the first). */
function stringValues(text: string, name: string): string[] {
  const out: { at: number; value: string }[] = [];
  const re = new RegExp(String.raw`/${name}\s*(?:\(((?:\\.|[^\\)])*)\)|<([0-9A-Fa-f\s]*)>)`, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ at: m.index, value: (m[1] === undefined ? decodeHex(m[2] ?? "") : unescapeLiteral(m[1])).trim() });
  }
  return out.filter((v) => v.value).map((v) => v.value);
}

const includesAny = (value: string | null, fragments: readonly string[]): string | null => {
  const lower = value?.toLowerCase() ?? "";
  return fragments.find((f) => lower.includes(f)) ?? null;
};

/** The number of saves the file carries: one %%EOF per revision; a linearized file legitimately has two for one revision. */
export function countRevisions(text: string): number {
  const eofs = (text.match(/%%EOF/g) ?? []).length;
  const linearized = /\/Linearized\b/.test(text.slice(0, 1024));
  return Math.max(1, linearized ? eofs - 1 : eofs);
}

const classOf = (value: string | null): "payroll" | "editor" | null => {
  if (includesAny(value, PAYROLL_PROCESSORS)) return "payroll";
  return includesAny(value, CONSUMER_EDITORS) ? "editor" : null;
};

function tagValues(text: string, tag: string): string[] {
  const [open, close] = [`<${tag}>`, `</${tag}>`];
  const out: string[] = [];
  for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, at + open.length)) {
    const end = text.indexOf(close, at);
    if (end < 0) break;
    out.push(text.slice(at + open.length, end).trim());
  }
  return out.filter(Boolean);
}

const sameSoftware = (a: string, b: string): boolean => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  const [cx, cy] = [classOf(a), classOf(b)];
  return x.includes(y) || y.includes(x) || (cx !== null && cx === cy);
};

/** Whether what the XMP packet names (producer, creator tool, history agents) is the software the information dictionary names. */
function xmpAgrees(text: string, creator: string | null, producer: string | null): boolean | null {
  const infos = [creator, producer].filter((v): v is string => v !== null);
  const checks: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["pdf:Producer", producer ? [producer] : []],
    ["xmp:CreatorTool", creator ? [creator] : []],
    ["stEvt:softwareAgent", infos],
  ];
  const named = checks.flatMap(([tag, expected]) => tagValues(text, tag).map((n) => ({ n, expected })));
  if (named.length === 0) return null;
  return named.every(({ n, expected }) => expected.some((e) => sameSoftware(n, e)));
}

/** PDF-META-005: `/Creator` and `/Producer` of different classes (a payroll generator and an editor), and whether the XMP agrees. */
function metadataSignals(text: string): Signal[] {
  const creator = stringValues(text, "Creator").at(-1) ?? null;
  const producer = stringValues(text, "Producer").at(-1) ?? null;
  const [creatorClass, producerClass] = [classOf(creator), classOf(producer)];
  if (!creatorClass || !producerClass || creatorClass === producerClass) return [];
  const agrees = xmpAgrees(text, creator, producer);
  const info = [...text.matchAll(/\/Info\s+(\d+)\s+\d+\s+R/g)].at(-1)?.[1];
  const xmp =
    agrees === null
      ? ""
      : agrees
        ? " The XMP metadata names the same software."
        : " The XMP metadata names other software.";
  return [
    pdfSignal(
      "PDF-META-005",
      agrees === null ? "xmpAbsent" : agrees ? "xmpAgrees" : "xmpDiffers",
      agrees === false ? "inconsistent" : "unusual",
      `The creator and the producer of the file are software of different kinds (${creatorClass} generator, ${producerClass}).${xmp}`,
      info ? { objectRef: `${info} 0 R` } : {},
    ),
  ];
}

export function analysePdf(bytes: Uint8Array, options: ForensicsOptions = {}): FraudReport {
  if (latin1(bytes.subarray(0, 5)) !== "%PDF-") throw new NotAPdfError();
  const text = latin1(bytes);
  const revisions = countRevisions(text);
  const producers = stringValues(text, "Producer");
  const first = producers[0] ?? null;
  const producer = producers.at(-1) ?? null;
  const anomalies: Anomaly[] = [];
  const add = (kind: AnomalyKind, level: SignalLevel, evidence: string) => {
    anomalies.push({ kind, level, page: null, bbox: null, evidence });
  };

  if (revisions > 1) {
    // A digital signature is saved as an incremental update by design: it is a weaker signal there.
    const signed = /\/ByteRange\s*\[/.test(text);
    add(
      "incremental-update",
      signed ? LEVEL_OF["incremental-update-signed"] : LEVEL_OF["incremental-update"],
      `The file was saved ${revisions} times: ${revisions - 1} change(s) were appended after the original.${signed ? " It carries a digital signature, which is saved that way too." : ""}`,
    );
  }
  if (first && producer && first !== producer)
    add(
      "producer-changed",
      LEVEL_OF["producer-changed"],
      `The producing software changed between saves: "${first}" then "${producer}".`,
    );
  if (options.documentKind === "payroll") {
    const editor = includesAny(producer, CONSUMER_EDITORS);
    if (editor && !includesAny(producer, PAYROLL_PROCESSORS))
      add(
        "producer-mismatch",
        LEVEL_OF["producer-mismatch"],
        `A pay stub is expected from a payroll system; this file was produced by "${producer}", a general PDF editor.`,
      );
  }
  const signals = [...revisionSignals(text, /\/ByteRange\s*\[/.test(text)), ...metadataSignals(text)];
  return { anomalies, revisions, producer, signals };
}
