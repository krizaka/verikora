import { createHash } from "node:crypto";

import { localDay } from "@krizaka/intl";
import {
  type Analysis,
  AUTHENTICITY_MAX_BYTES,
  type AuthenticityReport,
  COMPLIANCE_MAX_CHARS,
  type ComplianceReport,
  DATED_LEASE_RULESET,
  type DocumentKind,
  type ExtractionStatus,
  fromRunStatus,
  isExaminable,
  isExtracting,
  isOver,
  landlordSignals,
  reportOf,
  type RunPayload,
  type StartAnalysis,
  type StorageKind,
} from "@verikora/core";

import { holderOf as documentHolder } from "@/app/active-store";

import { overageBiller } from "../app/overage-biller";
import { systemClock } from "../app/system-clock";
import { assertAnalysisAllowed } from "./applicant-consent";
import { audit } from "./audit";
import { refundFailedAudit } from "./billing";
import { causeOf } from "./check-failure";
import { recordRealFile } from "./coupons/pilot-counters";
import { query } from "./db";
import { type AnalysisRow, declaredKindOf, isUuid, needsAttention, readBytes, toAnalysis } from "./documents";
import { refuse } from "./http";
import { withLines } from "./lease-lines";
import type { TextSource } from "./ocr/port";
import { readingProblem } from "./ocr/reading-check";
import { VERIKORA_OCR_RULES } from "./ocr/rules";
import { refusedWords } from "./refused-words";
import { checkReportOutput } from "./report-contract";
import { purgeIfDone } from "./retention";
import { withTenantShield } from "./rules/tenant-shield-report";
import { LAW_TIME_ZONE } from "./rulesets";
import { appSettings } from "./settings/instance";
import { sovkora } from "./sovkora";
import type { DocumentFileStore } from "./storage/port";

/**
 * An analysis is an Sovkora run. Starting one sends the document to the Studio that does the job — the compliance
 * check reads the text against a jurisdiction's rules, the authenticity check reads the PDF file itself — and keeps the
 * run id. Reading one asks Sovkora for the run until it is finished, then keeps the report Sovkora returned (and the
 * words a search should find in it). Verikora adds no verdict of its own.
 */
/** What the authenticity Studio examines as a file (document-authenticity 1.3.0 reads PDF, images and office files; a photo document is read at upload instead, ADR-0010). */

/**
 * What the Studio's input schema takes for a ruleset (sovkora-packs `compliance-check`, enforced by the engine: 400 outside it, which
 * Verikora showed as « Sovkora refused the document as sent »). `ruleset` names only the invoice and the service contract; the lease
 * is the jurisdiction's own and its version comes from `asOf`; the visit notice and the état des lieux are declared by their kind
 * (`declaredKind`, compliance-check 2.x). The dated lease reference stays Verikora's own record, never sent.
 */
const STUDIO_RULESET: Record<string, Record<string, string>> = {
  "qc-invoice": { ruleset: "qc-invoice" },
  "qc-service-contract": { ruleset: "qc-service-contract" },
  "qc-visit-notice": { declaredKind: "NOTICE" },
  "qc-premises-condition": { declaredKind: "CONDITION_REPORT" },
};

function studioRuleset(ruleset: string | undefined): Record<string, string> {
  if (!ruleset || DATED_LEASE_RULESET.test(ruleset)) {
    return {};
  }
  return STUDIO_RULESET[ruleset] ?? {};
}

export function runInputs(
  request: StartAnalysis,
  doc: { mimeType: string; text: string; content: Buffer; textSource?: TextSource | null; kind?: string | null },
  today = new Date(),
): Record<string, string> {
  if (request.studio === "compliance-check") {
    if (!doc.text.trim()) {
      throw refuse(422, "NO_TEXT", "This document has no text layer to check");
    }
    // The reading gate (ADR VER-019): a text read from an image that fails its check is never given to the rules, so no « absent » is
    // reported about a page that was not read.
    const unread = readingProblem(
      { text: doc.text, source: doc.textSource, mimeType: doc.mimeType, kind: doc.kind },
      VERIKORA_OCR_RULES,
    );
    if (unread) {
      throw refuse(422, "TEXT_NOT_READ", "The text of this document could not be read reliably", { reading: unread });
    }
    if (doc.text.length > COMPLIANCE_MAX_CHARS) {
      throw refuse(422, "TEXT_TOO_LONG", "This document is longer than the compliance check reads");
    }
    return {
      document: doc.text,
      jurisdiction: request.jurisdiction,
      asOf: request.asOf ?? localDay(today, LAW_TIME_ZONE),
      ...studioRuleset(request.ruleset),
    };
  }
  if (!isExaminable(doc.mimeType)) {
    throw refuse(422, "NOT_A_PDF", "The authenticity check reads PDF and Word files");
  }
  if (doc.content.length > AUTHENTICITY_MAX_BYTES) {
    throw refuse(422, "PDF_TOO_LARGE", "The authenticity check reads files up to 5 MB");
  }
  return {
    documentBase64: doc.content.toString("base64"),
    ...(request.expectedIssuer ? { expectedIssuer: request.expectedIssuer } : {}),
  };
}

/**
 * What is kept of a run's inputs (the text and the file are not): the Studio's inputs plus the ruleset the person's request named, which
 * is Verikora's own record (the reuse of a held result compares it, so a lease at two versions is never confused) even when the Studio
 * is not sent it.
 */
export function keptInputs(request: StartAnalysis, inputs: Record<string, string>): Record<string, string> {
  const kept = Object.fromEntries(Object.entries(inputs).filter(([k]) => k !== "document" && k !== "documentBase64"));
  return request.studio === "compliance-check" && request.ruleset ? { ...kept, ruleset: request.ruleset } : kept;
}

/** The words a search should find in a report: rule titles, explanations, quoted passages, citations, signals. */
export function searchText(report: ReturnType<typeof reportOf>): string {
  if (!report) {
    return "";
  }
  if ("findings" in report) {
    return report.findings
      .flatMap((f) => [f.ruleId, f.title ?? "", f.explanation, f.evidenceSpan?.quote ?? "", f.citation ?? ""])
      .join("\n");
  }
  return landlordSignals(report.signals)
    .flatMap((s) => [s.signalId, s.observation, s.mayIndicate ?? "", s.where ?? ""])
    .join("\n");
}

/**
 * The key of one start attempt: the document, the Studio, how many analyses of them exist and a digest of the inputs. A retry before
 * any row is inserted repeats it (Sovkora answers the run it started); the next real run, after a row, gets a new one; changed inputs
 * never reuse one (the edge would answer 422). 64 hex characters.
 */
export function startKey(documentId: string, studio: string, rows: number, inputs: Record<string, string>): string {
  // By name only, code unit by code unit: names are unique, so the order is total and never depends on the locale or on a comma.
  const byName = Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1));
  const digest = createHash("sha256").update(JSON.stringify(byName)).digest("hex");
  return createHash("sha256").update(`${documentId}:${studio}:${rows}:${digest}`).digest("hex");
}

/** The refusal of a start while the same check of the same document runs, or is being started. */
export const alreadyRunning = () => refuse(409, "ALREADY_RUNNING", "This check is already running");

/** Refuses the start while the owner's document has this check running. */
export async function assertNotRunning(
  ownerId: string,
  documentId: string,
  studio: StartAnalysis["studio"],
): Promise<void> {
  const [running] = await query(
    "SELECT a.id FROM analyses a JOIN documents d ON d.id = a.document_id WHERE d.owner_id = $1 AND a.document_id = $2 AND a.studio = $3 AND a.status = 'running'",
    [ownerId, documentId, studio],
  );
  if (running) {
    throw alreadyRunning();
  }
}

export async function startAnalysis(
  ownerId: string,
  documentId: string,
  request: StartAnalysis,
  flowVersionId: string | null = null,
  billedVia: string | null = null,
  store?: DocumentFileStore,
): Promise<Analysis> {
  if (!isUuid(documentId)) {
    throw refuse(404, "NOT_FOUND", "No such document");
  }
  const [doc] = await query<{
    mime_type: string;
    text: string;
    content: Buffer;
    storage: StorageKind;
    object_key: string | null;
    screening_id: string | null;
    extraction: ExtractionStatus;
    extraction_error: string | null;
    text_source: TextSource | null;
    kind: DocumentKind;
  }>(
    "SELECT mime_type, text, content, storage, object_key, screening_id, extraction, extraction_error, text_source, kind FROM documents WHERE owner_id = $1 AND id = $2",
    [ownerId, documentId],
  );
  if (!doc) {
    throw refuse(404, "NOT_FOUND", "No such document");
  }
  // The text is read after the upload answered (verikora#21): a check waits for it, or says why it will never come.
  if (isExtracting(doc.extraction)) {
    throw refuse(409, "EXTRACTING", "The document is still being read");
  }
  if (doc.extraction === "failed") {
    throw refuse(422, doc.extraction_error ?? "UNREADABLE_FILE", "The document could not be read");
  }
  // A document of an application is checked only while the applicant's consent to the document check stands (verikora#131).
  await assertAnalysisAllowed(doc.screening_id);
  // The file comes from where the document lives (a purged one has none: 409 NOT_KEPT); the compliance check reads the text, which a purge also removes.
  const content =
    request.studio === "compliance-check" ? doc.content : await readBytes(doc, { ownerId, id: documentId }, store);
  if (
    request.studio === "compliance-check" &&
    doc.storage === "none" &&
    doc.text === "" &&
    doc.content.length === 0 &&
    !doc.object_key
  ) {
    throw refuse(409, "NOT_KEPT", "This document is not kept: only its report stays");
  }
  await assertNotRunning(ownerId, documentId, request.studio);
  // The text is validated first (NO_TEXT, TEXT_TOO_LONG); only then the kind: a kind with no ruleset in force is said so, and the
  // lease's rules are never the fallback for it (ADR-089).
  const inputs = runInputs(request, {
    mimeType: doc.mime_type,
    text: doc.text,
    content,
    textSource: doc.text_source,
    kind: doc.kind,
  });
  if (
    request.studio === "compliance-check" &&
    !request.ruleset &&
    (await declaredKindOf(ownerId, documentId)) === "other"
  ) {
    throw refuse(422, "KIND_NOT_VERIFIED", "This kind of document is not checked against the law yet");
  }
  const [{ n }] = (await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM analyses WHERE document_id = $1 AND studio = $2",
    [documentId, request.studio],
  )) as [{ n: string }];
  const run = await sovkora().startRun(request.studio, inputs, startKey(documentId, request.studio, Number(n), inputs));
  const kept = keptInputs(request, inputs);
  const [row] = await query<AnalysisRow>(
    "INSERT INTO analyses (document_id, studio, status, run_id, blueprint_version, inputs, flow_version_id, billed_via) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *",
    [
      documentId,
      request.studio,
      fromRunStatus(run.status),
      run.id,
      run.blueprintVersion ?? null,
      JSON.stringify(kept),
      flowVersionId,
      billedVia,
    ],
  );
  await recordRealFile(ownerId, row!.id);
  return isOver(row!.status) ? refresh(row!, run) : toAnalysis(row!);
}

/** A run that failed gives its audit back (once: the person is not charged for a check that produced nothing) and the trail says so. True when something was given back now. */
async function giveBackFailedRun(row: AnalysisRow, error: string | null): Promise<boolean> {
  if (!(await refundFailedAudit(query, row.id, systemClock.now(), overageBiller()))) {
    return false;
  }
  const [owner] = await query<{ owner_id: string }>("SELECT owner_id FROM documents WHERE id = $1", [row.document_id]);
  await audit({
    actorId: owner?.owner_id ?? null,
    actorLabel: "system",
    action: "billing.audit_refunded",
    targetId: row.id,
    detail: { cause: causeOf(error), via: row.billed_via ?? null },
  });
  return true;
}

/**
 * The contract (krizaka-internal#3378): a finished run's output is read here, in one place, before any page. A report that fails the
 * schema, cites a passage the stored text does not hold, or uses a refused word is a coded failure (`REPORT_*`), never shown.
 */
async function readReport(
  row: AnalysisRow,
  run: RunPayload,
): Promise<{ report: ComplianceReport | AuthenticityReport | null; noReport: string | null }> {
  const text =
    (await query<{ text: string }>("SELECT text FROM documents WHERE id = $1", [row.document_id]))[0]?.text ?? "";
  const checked = checkReportOutput({
    studio: row.studio,
    outputs: run.outputs,
    documentText: text,
    refusedWords: await refusedWords(),
  });
  if (!checked.ok) {
    return { report: null, noReport: `${checked.code}: ${checked.detail}` };
  }
  // The line of each finding is read now: the text is purged once the check has run (verikora#129).
  const lined = "findings" in checked.report ? withLines(checked.report, text) : checked.report;
  // Tenant shield (verikora#104): when the lease ruleset exposed its figures, Section G (#554) compares the rents with the TAL's rate, and the payment clauses (#560) are read against art. 1904.
  const report = "findings" in lined ? await withTenantShield(lined, appSettings()) : lined;
  return { report, noReport: null };
}

/** Brings an analysis up to date with its Sovkora run (only while it runs; a finished one is kept as it was). */
export async function refresh(row: AnalysisRow, known?: RunPayload): Promise<Analysis> {
  if (row.status !== "running" && !known) {
    return toAnalysis(row);
  }
  if (!row.run_id) {
    return toAnalysis(row);
  }
  const run = known ?? (await sovkora().getRun(row.run_id));
  const status = fromRunStatus(run.status);
  if (!isOver(status)) {
    return toAnalysis(row);
  }
  const { report, noReport } = status === "succeeded" ? await readReport(row, run) : { report: null, noReport: null };
  const error = status === "succeeded" ? noReport : (run.errorMessage ?? `The run ended ${run.status}`);
  const [updated] = await query<AnalysisRow>(
    `UPDATE analyses SET status = $2, report = $3, error = $4, search_text = $5, blueprint_version = coalesce($6, blueprint_version), finished_at = coalesce($7::timestamptz, now())
      WHERE id = $1 RETURNING *`,
    [
      row.id,
      report ? status : "failed",
      report ? JSON.stringify({ ...report, attention: needsAttention(report) }) : null,
      error,
      searchText(report),
      run.blueprintVersion ?? null,
      run.finishedAt ?? null,
    ],
  );
  // A run that failed gives its audit back (once): the person is not charged for a check that produced nothing.
  const creditRestored = report ? false : await giveBackFailedRun(row, error);
  // Not kept: once the check has run, the file and the text are purged; only the report stays.
  await purgeIfDone(query, row.document_id, documentHolder);
  return toAnalysis(creditRestored ? { ...updated!, billed_via: `${row.billed_via}-refunded` } : updated!);
}

export async function getAnalysis(ownerId: string, documentId: string, analysisId: string): Promise<Analysis> {
  if (!isUuid(documentId) || !isUuid(analysisId)) {
    throw refuse(404, "NOT_FOUND", "No such analysis");
  }
  const [row] = await query<AnalysisRow>(
    "SELECT a.* FROM analyses a JOIN documents d ON d.id = a.document_id WHERE d.owner_id = $1 AND a.document_id = $2 AND a.id = $3",
    [ownerId, documentId, analysisId],
  );
  if (!row) {
    throw refuse(404, "NOT_FOUND", "No such analysis");
  }
  return refresh(row);
}
