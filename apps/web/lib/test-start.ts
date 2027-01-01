import { ANALYSIS_STATUS } from "@verikora/core";

import type { AnalysisRow } from "./documents";

/** One lease and its analyses in memory, for the tests of a check's start: the statements `startAnalysis` runs, no database. */
export const DOCUMENT_ID = "8f6b1c2e-1d2c-4b8a-9a55-0d1e2f3a4b5c";
export const RUN_ID = "0b6f0f0e-6a52-4f0e-9a51-3f1f2b7c9d10";

export const held = { text: "", rows: [] as AnalysisRow[] };

export function holdLease(text: string): void {
  held.text = text;
  held.rows = [];
}

const lease = () => ({
  mime_type: "text/plain",
  text: held.text,
  content: Buffer.from(held.text),
  storage: "database",
  object_key: null,
  screening_id: null,
  extraction: "done",
  extraction_error: null,
  text_source: null,
  kind: "lease",
});

function insert([documentId, studio, status, runId]: unknown[]): AnalysisRow {
  const row = {
    id: `analysis-${held.rows.length + 1}`,
    document_id: documentId,
    studio,
    status,
    run_id: runId,
    created_at: new Date("2026-11-13T12:00:00Z"),
  } as AnalysisRow;
  held.rows.push(row);
  return row;
}

async function query(text: string, values: unknown[] = []): Promise<unknown[]> {
  if (text.startsWith("INSERT INTO analyses")) {
    return [insert(values)];
  }
  if (text.startsWith("SELECT count(*)::text AS n FROM analyses")) {
    return [{ n: String(held.rows.length) }];
  }
  if (text.startsWith("SELECT a.id FROM analyses")) {
    return held.rows.filter((r) => r.status === ANALYSIS_STATUS.running);
  }
  return text.includes("FROM documents") ? [lease()] : [];
}

/** What a test puts in place of `./db`'s own two. */
export const database = { query, transaction: (work: (run: typeof query) => Promise<unknown>) => work(query) };
