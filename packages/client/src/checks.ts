import {
  type Analysis,
  type DocumentKind,
  type DocumentSummary,
  isExaminable,
  type Jurisdiction,
  JURISDICTIONS,
  type StartAnalysis,
  type Territory,
} from "@verikora/core";

export const CHECK = { compliance: "compliance-check", authenticity: "document-authenticity" } as const;

/** The Québec ruleset a kind other than a lease is checked against. */
const RULESET_OF_KIND = { contract: "qc-service-contract", invoice: "qc-invoice" } as const;

/** The laws a check of this account can be made under: its own, or each one when its territory names none (the person chooses). */
const lawsOf = (territory: Territory): readonly Jurisdiction[] => {
  const own = JURISDICTIONS.find((law) => law === territory);
  return own ? [own] : JURISDICTIONS;
};

/** The compliance checks of a kind: a lease under each of the laws, another kind under its Québec ruleset, « Autre » under none (ADR-089). */
function complianceOf(kind: DocumentKind, laws: readonly Jurisdiction[]): StartAnalysis[] {
  if (kind === "lease") {
    return laws.map((jurisdiction) => ({ studio: CHECK.compliance, jurisdiction }));
  }
  if (kind === "other" || !laws.includes("QC")) {
    return [];
  }
  return [{ studio: CHECK.compliance, jurisdiction: "QC", ruleset: RULESET_OF_KIND[kind] }];
}

type Checked = Pick<DocumentSummary, "kind" | "hasText" | "mimeType">;

/**
 * What a document can be checked for, best first, under the law of the account's territory. The compliance check reads the text, so a
 * scan with no text layer only gets the authenticity check (the web says the same); reading images is the engine's job, not the phone's.
 */
export function availableChecks(doc: Checked, territory: Territory): StartAnalysis[] {
  const authenticity: StartAnalysis[] = isExaminable(doc.mimeType) ? [{ studio: CHECK.authenticity }] : [];
  return [...(doc.hasText ? complianceOf(doc.kind, lawsOf(territory)) : []), ...authenticity];
}

/** The check that starts by itself once a document is sent; null when there is none, or when the person must choose the law: a check is paid work. */
export function firstCheck(doc: Checked, territory: Territory): StartAnalysis | null {
  const checks = availableChecks(doc, territory);
  return mustChooseLaw(checks) ? null : (checks[0] ?? null);
}

/** Several laws are possible and none is the account's. */
export const mustChooseLaw = (checks: readonly StartAnalysis[]): boolean =>
  checks.filter((check) => check.studio === CHECK.compliance).length > 1;

/** The words of a check: the compliance one names its law. */
export const checkLabelKey = (studio: Analysis["studio"], jurisdiction: string | undefined) => {
  if (studio !== CHECK.compliance) {
    return "check.authenticity" as const;
  }
  const law = JURISDICTIONS.find((known) => known === jurisdiction) ?? "QC";
  return `check.complianceUnder.${law}` as const;
};
