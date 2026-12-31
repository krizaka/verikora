import { type ComplianceReport, type Finding, reportOf, sovkoraRun, type VERDICTS } from "@verikora/core";
import { z } from "zod";

import { HOME_EXAMPLES, type HomeExampleId, type HomeExampleSource } from "@/content/home-examples";

import { compliancePackOf, say } from "./closing-note/data";
import { getDictionary, type Locale } from "./i18n";
import { ruleTitle } from "./rule-text";

type Verdict = (typeof VERDICTS)[number];
const TO_REVIEW: readonly Verdict[] = ["FAIL", "INSUFFICIENT_EVIDENCE"];
const MET: Verdict = "PASS";

/** The ruleset's own word while it awaits a professional's review. */
const AWAITING_REVIEW = "TO_REVIEW_BY_LAWYER";

/** The findings a tab shows; the others are counted. */
const SHOWN_FINDINGS = 3;

/** A line that names a party: a public page names no person, even an invented one. */
const NAMES_A_PARTY = /\b(?:Monsieur|Madame)\b/;

/** What `scripts/record-packs.mjs` wrote, for a run that finished. */
const recording = z.object({
  recordedAt: z.string(),
  document: z.object({ language: z.string(), text: z.string().min(1) }),
  run: sovkoraRun.extend({ status: z.literal("SUCCEEDED") }),
});

/** A finding of a recorded run, worded for the page. */
export interface HomeFinding {
  id: string;
  verdict: string;
  /** The rule's name, in the page's language. */
  title: string;
  /** What the finding means, in the plain words the product's note uses. */
  text: string;
  /** The article it cites. */
  reference: string;
  /** The words of the document it rests on; `null` when it is about something absent. */
  quote: string | null;
}

/** One tab of the example: a recorded run on a fictional document. */
export interface HomeExample {
  id: HomeExampleId;
  /** The document's own language (`fr-en`: both). */
  language: string;
  /** The document's own first line. */
  title: string;
  lines: readonly string[];
  /** The run says the text holds no signature. */
  unsigned: boolean;
  /** Nothing to review. */
  respected: boolean;
  /** The points to review; the rules met when there is none. */
  count: number;
  /** The rules the run evaluated. */
  total: number;
  findings: readonly HomeFinding[];
  /** The points counted and not shown. */
  rest: number;
  recordedAt: string;
}

export interface HomeReading {
  examples: readonly HomeExample[];
  /** No ruleset shown has been reviewed by a professional yet. */
  awaitsReview: boolean;
}

const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/** The article a citation names, without the gloss the ruleset adds after it in parentheses. */
export const shortReference = (citation: string): string => {
  const article = Math.max(citation.indexOf("art. "), 0);
  const gloss = citation.slice(article).search(/ \(\p{Ll}/u);
  return gloss < 0 ? citation : citation.slice(0, article + gloss);
};

const quoteOf = (finding: Finding): string | null => {
  const quote = finding.evidenceSpan?.quote;
  return quote ? oneLine(quote) : null;
};

function readRun(source: HomeExampleSource) {
  const parsed = recording.safeParse(source.proof);
  const report = parsed.success ? reportOf("compliance-check", parsed.data.run.outputs) : null;
  if (!parsed.success || !report || !("findings" in report)) {
    throw new Error(`the home's example "${source.id}" is not a finished recorded run`);
  }
  return { ...parsed.data, report };
}

/** The document's lines the page prints: its rules and its parties left out, cut after the last passage shown. */
function excerptOf(
  text: string,
  mode: HomeExampleSource["excerpt"],
  quoted: readonly string[],
  shown: readonly string[],
) {
  const [title = "", ...lines] = text
    .split("\n")
    .map(oneLine)
    .filter((line) => /\p{L}/u.test(line) && !NAMES_A_PARTY.test(line));
  const holds = (quotes: readonly string[]) => (line: string) => quotes.some((quote) => line.includes(quote));
  const kept = mode === "quoted" ? lines.filter(holds(quoted)) : lines;
  const last = kept.reduce((found, line, index) => (holds(shown)(line) ? index : found), -1);
  return { title: title.replace(/ \([^)]*\)$/, ""), lines: kept.slice(0, last + 1) };
}

function worded(finding: Finding, report: ComplianceReport, locale: Locale): HomeFinding {
  const verdicts: Readonly<Record<string, string | undefined>> = getDictionary(locale).run.verdicts;
  const plain = compliancePackOf(report.rulesetId)?.rules[finding.ruleId];
  if (!plain) {
    throw new Error(`the rule ${finding.ruleId} has no plain words: add them to its pack`);
  }
  return {
    id: finding.ruleId,
    verdict: verdicts[finding.verdict] ?? finding.verdict,
    title: ruleTitle(finding.ruleId, locale, finding.title),
    text: say(finding.verdict === MET ? plain.ok : plain.attention, locale),
    reference: shortReference(finding.citation ?? ""),
    quote: quoteOf(finding),
  };
}

function exampleOf(source: HomeExampleSource, locale: Locale) {
  const { document, recordedAt, report } = readRun(source);
  const failed = report.findings.filter((f) => TO_REVIEW.some((verdict) => verdict === f.verdict));
  const respected = failed.length === 0;
  const counted = respected ? report.findings.filter((f) => f.verdict === MET) : failed;
  const text = oneLine(document.text);
  /** Where a finding reads in the document; what is absent comes last. */
  const place = (finding: HomeFinding) => (finding.quote ? text.indexOf(finding.quote) : text.length);
  const findings = counted
    .slice(0, SHOWN_FINDINGS)
    .map((f) => worded(f, report, locale))
    .sort((a, b) => place(a) - place(b));
  const quotes = (of: readonly (string | null)[]) => of.filter((quote) => quote !== null);
  const example: HomeExample = {
    id: source.id,
    language: document.language,
    ...excerptOf(
      document.text,
      source.excerpt,
      quotes(report.findings.map(quoteOf)),
      quotes(findings.map((f) => f.quote)),
    ),
    unsigned: failed.some((f) => f.ruleId === source.signatureRule),
    respected,
    count: counted.length,
    total: report.findings.length,
    findings,
    rest: counted.length - findings.length,
    recordedAt,
  };
  return { example, awaitsReview: report.reviewStatus === AWAITING_REVIEW };
}

/** What the public home shows of the recorded runs (krizaka-internal#8652): read from them at build, never typed. */
export function homeReading(locale: Locale, sources: readonly HomeExampleSource[] = HOME_EXAMPLES): HomeReading {
  const read = sources.map((source) => exampleOf(source, locale));
  return { examples: read.map((r) => r.example), awaitsReview: read.every((r) => r.awaitsReview) };
}
