import type { Studio } from "@verikora/core";
import type { QueryResultRow } from "pg";

import type { PreflightOutcome } from "./preflight/port";
import { LAW_TIME_ZONE } from "./rulesets";

/**
 * The application side of the pre-flight (ADR-0005): the outcomes kept for the metrics, and the reuse of a result Verikora
 * already holds. A refused file and a reused result are Sovkora runs that did not happen; the estimated cost of one run is
 * configuration (`APP_ESTIMATED_RUN_COST_CENTS`) and the figures are labelled as an estimate.
 */
type Query = <T extends QueryResultRow>(text: string, values?: unknown[]) => Promise<T[]>;

export async function recordPreflight(
  query: Query,
  accountId: string,
  outcome: PreflightOutcome["kind"],
  reason: string | null = null,
): Promise<void> {
  await query("INSERT INTO preflight_events (account_id, outcome, reason) VALUES ($1, $2, $3)", [
    accountId,
    outcome,
    reason,
  ]);
}

export interface PreflightMetrics {
  tenantId: string | null;
  accepted: number;
  rejected: number;
  reused: number;
  runsAvoided: number;
  estimatedSavedCents: number;
}

export async function preflightMetrics(query: Query, estimatedRunCostCents: number): Promise<PreflightMetrics[]> {
  const rows = await query<{ account_id: string | null; accepted: string; rejected: string; reused: string }>(
    `SELECT account_id,
            count(*) FILTER (WHERE outcome = 'accepted') AS accepted,
            count(*) FILTER (WHERE outcome = 'rejected') AS rejected,
            count(*) FILTER (WHERE outcome = 'reused') AS reused
       FROM preflight_events GROUP BY account_id ORDER BY count(*) DESC LIMIT 200`,
  );
  return rows.map((r) => {
    const avoided = Number(r.rejected) + Number(r.reused);
    return {
      tenantId: r.account_id,
      accepted: Number(r.accepted),
      rejected: Number(r.rejected),
      reused: Number(r.reused),
      runsAvoided: avoided,
      estimatedSavedCents: avoided * estimatedRunCostCents,
    };
  });
}

/**
 * What each input of a check's request does to the reuse of a held result: `compared` (it changes the answer, so a run with
 * another value is never reused) or `ignored` (it does not). A new input of `StartAnalysis` fails the test until it is decided here.
 */
export const REUSE_RULE = {
  studio: "compared",
  jurisdiction: "compared",
  asOf: "compared",
  ruleset: "compared",
  expectedIssuer: "compared",
  // Files the document only: the engine never receives it, and the rules it chooses are the jurisdiction and the ruleset above.
  documentType: "ignored",
} as const satisfies Record<string, "compared" | "ignored">;

/** The date clause of the reuse query and its one parameter ($10), chosen together; only the compliance Studio has a date. */
function asOfCondition(studio: Studio, asOf: string | null): { sql: string; params: string[] } {
  if (studio !== "compliance-check") {
    return { sql: "", params: [] };
  }
  if (asOf) {
    return { sql: "AND a.inputs->>'asOf' = $10", params: [asOf] };
  }
  return {
    sql: "AND a.inputs->>'asOf' = to_char(a.created_at AT TIME ZONE $10, 'YYYY-MM-DD')",
    params: [LAW_TIME_ZONE],
  };
}

/**
 * A result already held: the same document (a tenant keeps one row per SHA-256), the same Studio, the same rules (jurisdiction,
 * ruleset, expected issuer) and the same date of the law, under the Studio version now in force. A date asked: only a run at that
 * `inputs.asOf`. None asked: only a run made for its own day, never one made for a chosen date.
 * Returns the analysis id of the newest such run. A deleted document takes its analyses with it (ON DELETE CASCADE): a purged document is never reused.
 */
export async function findReusableAnalysis(
  query: Query,
  p: {
    reuseDays: number;
    now: Date;
    ownerId: string;
    documentId: string;
    studio: Studio;
    jurisdiction: string | null;
    ruleset: string | null;
    expectedIssuer: string | null;
    /** The date of the law asked (`YYYY-MM-DD`), or null when none was: a check without one is « for today ». */
    asOf: string | null;
  },
): Promise<string | null> {
  if (p.reuseDays <= 0) return null; // reuse switched off
  const [current] = await query<{ blueprint_version: string }>(
    "SELECT blueprint_version FROM analyses WHERE studio = $1 AND blueprint_version IS NOT NULL ORDER BY created_at DESC LIMIT 1",
    [p.studio],
  );
  if (!current) return null;
  // A date asked: only a run at that date. None asked: only a run made for its own day, never one made for a chosen date.
  const asOf = asOfCondition(p.studio, p.asOf);
  const [row] = await query<{ id: string }>(
    `SELECT a.id FROM analyses a JOIN documents d ON d.id = a.document_id
      WHERE d.owner_id = $1 AND d.id = $2 AND a.studio = $3 AND a.status = 'succeeded' AND a.run_id IS NOT NULL AND a.blueprint_version = $4 AND a.created_at >= $8::timestamptz - make_interval(days => $9)
        AND COALESCE(a.inputs->>'jurisdiction', '') = $5 AND COALESCE(a.inputs->>'ruleset', '') = $6 AND COALESCE(a.inputs->>'expectedIssuer', '') = $7
        ${asOf.sql}
      ORDER BY a.created_at DESC LIMIT 1`,
    [
      p.ownerId,
      p.documentId,
      p.studio,
      current.blueprint_version,
      p.jurisdiction ?? "",
      p.ruleset ?? "",
      p.expectedIssuer ?? "",
      p.now,
      p.reuseDays,
      ...asOf.params,
    ],
  );
  return row?.id ?? null;
}
