import { format } from "@krizaka/i18n";
import {
  PDF_NOT_EXAMINED,
  PDF_SIGNAL_VARIANTS,
  type Signal,
  SIGNAL_FAMILIES,
  type SignalFamily,
  signalFamily,
} from "@verikora/core";

/**
 * The cards of a document's traces of editing (ADR-0014, verikora#625), pure. A card says what was observed in the file, where, its
 * ordinary explanations and what to ask for — never that a document is false and never a total: no score, no sort of any kind
 * across signals or people. The words are messages (`console.analysis.traces.*`); `say` reads them by their key under `traces`.
 */
export type TraceSay = (key: string, vars?: Record<string, string | number>) => string;

/** A `TraceSay` over a messages table (`console.analysis.traces`), for a page that is handed its words rather than reading a provider: a dotted key, `{name}` variables. */
export const sayFrom =
  (table: object): TraceSay =>
  (key, vars) => {
    const found = key
      .split(".")
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], table);
    return typeof found === "string" ? format(found, vars) : key;
  };

export interface TraceGroup<T = Signal> {
  family: SignalFamily;
  signals: T[];
}

/** The signals by family, in the order a report reads them (history, layout, images, figures, across); within a family, as the engine sent them. */
export function groupByFamily<T extends Pick<Signal, "signalId" | "family">>(signals: readonly T[]): TraceGroup<T>[] {
  return SIGNAL_FAMILIES.map((family) => ({
    family,
    signals: signals.filter((s) => signalFamily(s) === family),
  })).filter((g) => g.signals.length > 0);
}

/** Where the signal sits in the file, as words: the page, the later save, the field. Empty when the engine gave no evidence. */
export function evidenceLines(say: TraceSay, s: Pick<Signal, "evidence">): string[] {
  const e = s.evidence;
  if (!e) {
    return [];
  }
  return [
    e.page ? say("page", { page: e.page }) : "",
    e.revision ? say("revision", { revision: e.revision }) : "",
    e.field ? say("field", { field: e.field }) : "",
  ].filter(Boolean);
}

/** The evidence and the engine's own « where », on one line. */
export const whereOf = (say: TraceSay, s: Pick<Signal, "evidence" | "where">): string =>
  [...evidenceLines(say, s), s.where].filter(Boolean).join(" · ");

/** What to ask the applicant or the issuer for: the engine's own line when it sent one, else the family's. */
export const askForOf = (say: TraceSay, s: Pick<Signal, "askFor" | "signalId" | "family">): string =>
  s.askFor ?? say(`askFor.${signalFamily(s)}`);

/** The ordinary explanations of the family, which every card carries next to what the signal may indicate. */
export const ordinaryOf = (say: TraceSay, s: Pick<Signal, "signalId" | "family">): string =>
  say(`ordinary.${signalFamily(s)}`);

/**
 * The words of a signal read from a PDF (`PDF-REV-002`, `PDF-META-005`, `PDF-LAYER-001`, `PDF-FONT-002`): written by hand in the
 * catalogues under `signals.<id>.<variant>`, with the ordinary explanation. A signal with no such words keeps the engine's own.
 */
const wordsKey = (s: Pick<Signal, "signalId" | "variant">, part: "observation" | "mayIndicate"): string =>
  `signals.${s.signalId}.${s.variant ?? "default"}.${part}`;

const hasWords = (s: Pick<Signal, "signalId" | "variant">): boolean =>
  Object.hasOwn(PDF_SIGNAL_VARIANTS, s.signalId) &&
  (PDF_SIGNAL_VARIANTS[s.signalId as keyof typeof PDF_SIGNAL_VARIANTS] as readonly string[]).includes(s.variant ?? "");

const saidOr = (
  say: TraceSay,
  s: Pick<Signal, "signalId" | "variant">,
  part: "observation" | "mayIndicate",
  own: string | undefined,
) => (hasWords(s) ? say(wordsKey(s, part)) : own);

export const observationOf = (say: TraceSay, s: Pick<Signal, "signalId" | "variant" | "observation">): string =>
  saidOr(say, s, "observation", s.observation) ?? s.observation;

export const mayIndicateOf = (
  say: TraceSay,
  s: Pick<Signal, "signalId" | "variant" | "mayIndicate">,
): string | undefined => saidOr(say, s, "mayIndicate", s.mayIndicate);

/** What a PDF reading does not examine, as words; empty unless a signal of a PDF is in the report. */
export const pdfNotExaminedOf = (say: TraceSay, signals: readonly Pick<Signal, "signalId">[]): string[] =>
  signals.some((s) => s.signalId.startsWith("PDF-")) ? PDF_NOT_EXAMINED.map((id) => say(`notExaminedItems.${id}`)) : [];

/** The tone of a level: never red. « Inconsistent » is a warning, because red reads as a verdict. */
export const levelTone = (level: string): "neutral" | "warning" => (level === "observé" ? "neutral" : "warning");

/** The words a trace may never use, in either language (ADR-0014 §1), as whole words (letters on either side make another word), and the percent sign. */
const REFUSED = [
  "forged",
  "forgery",
  "fake",
  "fakes",
  "fraud",
  "fraudulent",
  "falsified",
  "counterfeit",
  "risk score",
  "score",
  "scores",
  "faux",
  "fausse",
  "falsifié",
  "falsifiée",
  "frauduleux",
  "frauduleuse",
  "fraude",
  "contrefait",
  "contrefaite",
  "trafiqué",
  "trafiquée",
];
export const VERDICT_WORDS = new RegExp(String.raw`(?<!\p{L})(?:${REFUSED.join("|")})(?!\p{L})|%`, "iu");
