import type { Finding, VERDICTS } from "@verikora/core";

import { HERO } from "@/content/recorded-runs/samples.mjs";

import { getDictionary, type Locale } from "./i18n";
import { awaitsLawyerReview, heroFinding } from "./landing";
import { recordedRun } from "./recorded-runs";
import { ruleExplanation, ruleTitle } from "./rule-text";

/** The language the sample lease and the engine's explanations are written in, on every page. */
export const LEASE_LANGUAGE = "fr" satisfies Locale;

/** The mark a sample's fictional parties carry: a public page names no person, even an invented one. */
const FICTIONAL_PARTY = "(fictif)";

const FAILED: (typeof VERDICTS)[number] = "FAIL";

/** A finding of the recorded reading, worded for a page. */
export interface HomeFinding {
  id: string;
  verdict: string;
  title: string;
  explanation: string;
  /** The language the explanation is really in: the engine writes French, whatever the page's. */
  explanationLanguage: Locale;
  /** The article it cites. */
  reference: string;
  /** The words of the lease it rests on; `null` when it is about something absent. */
  quote: string | null;
}

export interface HomeReading {
  /** The lease's lines the page prints. */
  lines: readonly string[];
  hero: HomeFinding;
  /** The points not respected, the missing items first. */
  findings: readonly HomeFinding[];
  recordedAt: string;
  awaitsLawyer: boolean;
}

/** The lease without its title line and without the lines that name the parties. */
export const leaseExcerpt = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(1)
    .filter((line) => !line.includes(FICTIONAL_PARTY));

/** The findings a reading did not pass, those with nothing to quote first: what is absent is what a reread by hand misses. */
export function failedFindings<F extends Pick<Finding, "verdict" | "evidenceSpan">>(findings: readonly F[]): F[] {
  const failed = findings.filter((f) => f.verdict === FAILED);
  return [...failed.filter((f) => !f.evidenceSpan?.quote), ...failed.filter((f) => f.evidenceSpan?.quote)];
}

function worded(finding: Finding, locale: Locale): HomeFinding {
  const verdicts: Readonly<Record<string, string | undefined>> = getDictionary(locale).run.verdicts;
  const explanation = ruleExplanation(finding.ruleId, locale, finding.explanation, finding.explanationEn);
  return {
    id: finding.ruleId,
    verdict: verdicts[finding.verdict] ?? finding.verdict,
    title: ruleTitle(finding.ruleId, locale, finding.title),
    explanation,
    explanationLanguage: explanation === finding.explanation ? LEASE_LANGUAGE : locale,
    reference: finding.citation ?? "",
    quote: finding.evidenceSpan?.quote ?? null,
  };
}

/** What the public home shows of the recorded reading (krizaka-internal#8082): read from the run, never typed. */
export function homeReading(locale: Locale): HomeReading {
  const run = recordedRun(HERO.run);
  return {
    lines: leaseExcerpt(run.document.text),
    hero: worded(heroFinding(), locale),
    findings: failedFindings(run.report.findings).map((f) => worded(f, locale)),
    recordedAt: run.recordedAt,
    awaitsLawyer: awaitsLawyerReview(),
  };
}
