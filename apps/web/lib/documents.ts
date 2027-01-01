import { createHash, randomUUID } from "node:crypto";

import {
  acceptedMimeOfKind,
  type AcceptedType,
  type Analysis,
  ANALYSIS_STATUS,
  type AnalysisStatus,
  type AuthenticityReport,
  type CloudOwner,
  type ComplianceReport,
  type DocumentDetail,
  type DocumentInsight,
  type DocumentKind,
  type DocumentStatus,
  type DocumentSummary,
  type ExtractionStatus,
  landlordSignals,
  READING_VERDICT,
  type ReadingDecision,
  type Signal,
  type StorageKind,
  type Studio,
  type TextSource,
} from "@verikora/core";

import { withApplicationDocuments } from "./applicant-lock";
import { query } from "./db";
import { REMOVAL, type Removal, removeFrom } from "./document-objects";
import { ExtractionError } from "./extraction/isolated";
import { isGenericName } from "./generic-name";
import { codeOf, HttpError, refuse } from "./http";
import { logError } from "./log";
import { readText } from "./pdf-text";
import { personalInfo } from "./pii";
import { createInspector } from "./preflight/inspector";
import { type FileKind, OUTCOME, type PreflightRules, type RejectReason } from "./preflight/port";
import { VERIKORA_RULES } from "./preflight/rules";
import { ReadingRefused } from "./reading-refused";
import {
  EXTERNAL,
  HOLDS_BYTES,
  legacyObjectKey,
  objectKey,
  PURGE_ROUNDS,
  purgeDeadline,
  storageFor,
} from "./retention";
import { localStore } from "./storage/local";
import type { DocumentFileStore, DocumentStoreDescriptor } from "./storage/port";
import { storedAs } from "./storage/where";
import { DEV_TENANT } from "./tenant";
import { understanding } from "./understanding";

interface DocumentRow {
  id: string;
  title: string;
  filename: string;
  mime_type: AcceptedType;
  kind: DocumentKind;
  kind_named: boolean;
  size_bytes: number;
  pages: number | null;
  has_text: boolean;
  created_at: Date;
  extraction: ExtractionStatus;
  /** The reading check's decision kept in `text_source` (a document read from an image). */
  reading: ReadingDecision | null;
  statuses: ({ studio: Studio } & LatestAnalysis)[] | null;
}

export interface AnalysisRow {
  id: string;
  document_id: string;
  studio: Studio;
  status: AnalysisStatus;
  run_id: string | null;
  blueprint_version: string | null;
  inputs: Record<string, string>;
  report: ComplianceReport | AuthenticityReport | null;
  error: string | null;
  billed_via?: string | null;
  created_at: Date;
  finished_at: Date | null;
}

/** Whether a report asks for attention: any failed rule (the report page lists them all as « À regarder »), or a signal Sovkora calls incoherent. */
export function needsAttention(report: ComplianceReport | AuthenticityReport | null): boolean {
  if (!report) return false;
  if ("findings" in report) return report.findings.some((f) => f.verdict === "FAIL");
  return report.signals.some((s) => s.level === "incohérent");
}

/**
 * Whether a stored report holds a failed blocking rule, in SQL over `analyses` aliased `alias` (krizaka-internal#4134): read from the
 * findings themselves, so a report written before this flag existed reads the same as a new one. The report body says « À corriger »
 * on the same rule (`verdictOf`: any blocking failure makes the tone « danger »).
 */
export const blockingSql = (alias: string) =>
  `jsonb_path_exists(coalesce(${alias}.report, '{}'::jsonb), '$.findings[*] ? (@.verdict == "FAIL" && @.severity == "BLOCKING")')`;

/** One analysis as the state reads it: `blocking` is a failed blocking rule (absent: none). */
export interface LatestAnalysis {
  status: AnalysisStatus;
  attention: boolean;
  blocking?: boolean;
}

/** A document's state from its latest analysis per Studio: a failed blocking rule reads « À corriger » before any point to look at. */
export function documentStatus(latest: LatestAnalysis[]): DocumentStatus {
  if (latest.length === 0) return "stored";
  if (latest.some((a) => a.status === "running")) return "analysing";
  const read = latest.filter((a) => a.status === "succeeded");
  if (read.some((a) => a.blocking)) return "blocking";
  if (read.some((a) => a.attention)) return "attention";
  return read.length === 0 ? "failed" : "checked";
}

// A reading that was queued or running and never ended (the process restarted) is shown as failed after a few minutes, never as an endless wait.
const SUMMARY_COLUMNS = `d.id, d.title, d.filename, d.mime_type, d.kind, d.kind_named, d.size_bytes, d.pages, d.text <> '' AS has_text, d.created_at,
  CASE WHEN d.extraction IN ('queued', 'running') AND d.extraction_at < now() - interval '3 minutes' THEN 'failed' ELSE d.extraction END AS extraction,
  d.text_source->'reading' AS reading,
  (SELECT json_agg(json_build_object('studio', l.studio, 'status', l.status, 'attention', l.attention, 'blocking', l.blocking))
     FROM (SELECT DISTINCT ON (a.studio) a.studio, a.status, coalesce((a.report->>'attention')::boolean, false) AS attention, ${blockingSql("a")} AS blocking
             FROM analyses a WHERE a.document_id = d.id ORDER BY a.studio, a.created_at DESC) l) AS statuses`;

function summary(row: DocumentRow): DocumentSummary {
  return {
    id: row.id,
    title: row.title,
    filename: row.filename,
    mimeType: row.mime_type,
    kind: row.kind,
    kindNamed: row.kind_named,
    sizeBytes: row.size_bytes,
    pages: row.pages,
    hasText: row.has_text,
    status: documentStatus(row.statuses ?? []),
    extraction: row.extraction,
    readingRefused: row.reading?.verdict === READING_VERDICT.refused ? row.reading : null,
    createdAt: row.created_at.toISOString(),
  };
}

export function toAnalysis(row: AnalysisRow): Analysis {
  const report = { ...((row.report ?? {}) as Record<string, unknown>) };
  delete report.attention;
  // The signals over the false-positive bar stay in the stored report (the run, for measurement) and are never given on (verikora#651).
  if (Array.isArray(report.signals)) {
    report.signals = landlordSignals(report.signals as Signal[]);
  }
  return {
    id: row.id,
    studio: row.studio,
    status: row.status,
    runId: row.run_id,
    blueprintVersion: row.blueprint_version,
    inputs: Object.fromEntries(
      Object.entries(row.inputs ?? {}).filter(([k]) => k !== "documentBase64" && k !== "document"),
    ),
    report: row.report ? (report as unknown as Analysis["report"]) : null,
    error: row.error,
    ...(row.status === ANALYSIS_STATUS.failed && row.billed_via?.endsWith("-refunded") ? { creditRestored: true } : {}),
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

export async function listDocuments(ownerId: string): Promise<DocumentSummary[]> {
  const rows = await query<DocumentRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM documents d WHERE d.owner_id = $1 ORDER BY d.created_at DESC LIMIT 500`,
    [ownerId],
  );
  return rows.map(summary);
}

/** The summaries of these documents (the organisation hands out ids), in the order given. */
export async function documentsByIds(ownerId: string, ids: string[]): Promise<DocumentSummary[]> {
  if (!ids.length) return [];
  const rows = await query<DocumentRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM documents d WHERE d.owner_id = $1 AND d.id = ANY($2::uuid[])`,
    [ownerId, ids],
  );
  const byId = new Map(rows.map((r) => [r.id, summary(r)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export async function getDocument(ownerId: string, id: string): Promise<DocumentDetail> {
  if (!isUuid(id)) throw refuse(404, "NOT_FOUND", "No such document");
  const [row] = await query<
    DocumentRow & { sha256: string; text: string; text_source: TextSource | null; extraction_error: string | null }
  >(
    `SELECT ${SUMMARY_COLUMNS}, d.sha256, d.text, d.text_source, d.extraction_error FROM documents d WHERE d.owner_id = $1 AND d.id = $2`,
    [ownerId, id],
  );
  if (!row) throw refuse(404, "NOT_FOUND", "No such document");
  const analyses = await query<AnalysisRow>(
    "SELECT * FROM analyses WHERE document_id = $1 ORDER BY created_at DESC LIMIT 50",
    [id],
  );
  return {
    ...summary(row),
    extractionError: row.extraction === "failed" ? (row.extraction_error ?? "UNREADABLE_FILE") : null,
    sha256: row.sha256,
    text: row.text,
    textSource: row.text_source ?? undefined,
    insight: row.text ? insightOf(row.text, row.pages) : undefined,
    analyses: analyses.map(toAnalysis),
  };
}

/** Whether a document was made from photos (its file is a PDF Verikora assembled: file-level authenticity signals would describe Verikora, not the document). */
export async function isPhotoDocument(ownerId: string, id: string): Promise<boolean> {
  const [row] = await query<{ photo: boolean }>(
    "SELECT text_source IS NOT NULL AS photo FROM documents WHERE owner_id = $1 AND id = $2",
    [ownerId, id],
  );
  return row?.photo ?? false;
}

/**
 * The person's answer to « Quel document ? » is kept, and wins over the type the reading wrote: the same file dropped again does not
 * ask twice (krizaka-internal#3981, #8164). `named` false is a check whose request does not say who chose its type (the phone, a
 * recognised file started on its drop): it answers only for a document that holds no type, which a reading never starts.
 */
export async function rememberDeclaredKind(
  ownerId: string,
  id: string,
  kind: DocumentKind,
  named: boolean,
): Promise<void> {
  await query(
    "UPDATE documents SET kind = $3, kind_named = true WHERE owner_id = $1 AND id = $2 AND ($4 OR kind = 'other')",
    [ownerId, id, kind, named],
  );
}

/** Whether an upload names its document's type: « other » says that nobody did. */
const namesKind = (requested: DocumentKind | "auto"): boolean => requested !== "auto" && requested !== "other";

/** A file already there, sent again with its type: the person's answer replaces the one the reading wrote. */
async function nameDuplicate(
  ownerId: string,
  row: DocumentRow,
  requested: DocumentKind | "auto",
): Promise<DocumentRow> {
  if (requested === "auto" || requested === "other") {
    return row;
  }
  await rememberDeclaredKind(ownerId, row.id, requested, true);
  return { ...row, kind: requested, kind_named: true };
}

/** The kind declared on a document (« Quel document ? »): the compliance check never falls back to a lease's rules for `other`. */
export async function declaredKindOf(ownerId: string, id: string): Promise<DocumentKind | null> {
  const [row] = await query<{ kind: DocumentKind }>("SELECT kind FROM documents WHERE owner_id = $1 AND id = $2", [
    ownerId,
    id,
  ]);
  return row?.kind ?? null;
}

/** Where a document lives and until when (the info panel, ADR-0007), from its row and the store configured now. */
export async function documentStorage(
  ownerId: string,
  id: string,
  describe: (owner: CloudOwner) => DocumentStoreDescriptor,
): Promise<{ storage: DocumentStoreDescriptor; retainUntil: string | null; purged: boolean }> {
  if (!isUuid(id)) throw refuse(404, "NOT_FOUND", "No such document");
  const [row] = await query<{
    storage: StorageKind;
    storage_owner: CloudOwner;
    retain_until: Date | null;
    purged: boolean;
  }>(
    "SELECT storage, storage_owner, retain_until, (storage = 'none' AND object_key IS NULL AND octet_length(content) = 0 AND text = '') AS purged FROM documents WHERE owner_id = $1 AND id = $2",
    [ownerId, id],
  );
  if (!row) throw refuse(404, "NOT_FOUND", "No such document");
  return {
    storage: storedAs(row.storage, describe(row.storage_owner)),
    retainUntil: row.retain_until?.toISOString() ?? null,
    purged: row.purged,
  };
}

/**
 * The bytes of a document (ADR-0012, dual read): from the store by the row's `object_key`; else from the external store that holds
 * a legacy kept document; else from the legacy column; a purged document has none (409 NOT_KEPT).
 */
export async function readBytes(
  row: { mime_type: string; content: Buffer; storage: StorageKind; object_key?: string | null },
  ids: { ownerId: string; id: string },
  store?: DocumentFileStore,
): Promise<Buffer> {
  if (row.object_key) {
    if (!store) throw refuse(409, "STORAGE_UNAVAILABLE", "The storage that holds this document is not available");
    const found = await store.get(row.object_key);
    if (!found) throw refuse(404, "NOT_FOUND", "No such document");
    return Buffer.from(found.bytes);
  }
  if (EXTERNAL.has(row.storage)) {
    if (!store || store.describe().kind !== row.storage)
      throw refuse(409, "STORAGE_UNAVAILABLE", "The storage that holds this document is not available");
    const found = await store.get(legacyObjectKey(ids.ownerId, ids.id, row.mime_type));
    if (!found) throw refuse(404, "NOT_FOUND", "No such document");
    return Buffer.from(found.bytes);
  }
  if (row.storage === "none" && row.content.length === 0)
    throw refuse(409, "NOT_KEPT", "This document is not kept: only its report stays");
  return row.content;
}

export async function getFile(
  ownerId: string,
  id: string,
  store?: DocumentFileStore,
): Promise<{ filename: string; mimeType: string; content: Buffer }> {
  if (!isUuid(id)) throw refuse(404, "NOT_FOUND", "No such document");
  const [row] = await query<{
    filename: string;
    mime_type: string;
    content: Buffer;
    storage: StorageKind;
    object_key: string | null;
  }>("SELECT filename, mime_type, content, storage, object_key FROM documents WHERE owner_id = $1 AND id = $2", [
    ownerId,
    id,
  ]);
  if (!row) throw refuse(404, "NOT_FOUND", "No such document");
  return { filename: row.filename, mimeType: row.mime_type, content: await readBytes(row, { ownerId, id }, store) };
}

/** The store that holds a document, by its id: a lease and its annexes may sit in different ones. */
export type StoreOf = (documentId: string) => Promise<DocumentFileStore | undefined>;
const noStore: StoreOf = async () => undefined;

/** Deletes a document at once: its annexes, its file on the store, then the row (its reports go with it). Says what became of the file. */
export async function deleteDocument(ownerId: string, id: string, storeOf: StoreOf = noStore): Promise<Removal> {
  if (!isUuid(id)) throw refuse(404, "NOT_FOUND", "No such document");
  for (let round = 0; round < PURGE_ROUNDS; round += 1) {
    await deleteAnnexes(ownerId, id, storeOf);
    const removal = await deleteOnce(ownerId, id, storeOf);
    if (removal) {
      return removal;
    }
  }
  throw refuse(409, "STORAGE_UNAVAILABLE", "This document is still being read");
}

/** Deletes a document of a list being emptied: one that went meanwhile (with its lease, or from another tab) is done. */
export async function deleteListed(ownerId: string, id: string, storeOf?: StoreOf): Promise<Removal> {
  try {
    return await deleteDocument(ownerId, id, storeOf);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      return REMOVAL.gone;
    }
    throw error;
  }
}

/** The annexes of a lease go before it: its row takes theirs with it, and their files would have nothing left to name them. */
async function deleteAnnexes(ownerId: string, leaseId: string, storeOf: StoreOf): Promise<void> {
  const annexes = await query<{ id: string }>(
    "SELECT id FROM documents WHERE owner_id = $1 AND lease_id = $2 ORDER BY id",
    [ownerId, leaseId],
  );
  for (const annex of annexes) {
    await deleteListed(ownerId, annex.id, storeOf);
  }
}

/** Deletes a file, or says that its store did not answer: the document then stays whole, and the person can try again. */
async function removeOrRefuse(store: DocumentFileStore, key: string): Promise<Removal> {
  try {
    return await removeFrom(store, key);
  } catch (error) {
    logError("documents: the store did not delete a file", error);
    throw refuse(409, "STORAGE_UNAVAILABLE", "The storage that holds this document did not answer");
  }
}

/** What a row says of its stored file. */
interface StoredFile {
  mime_type: string;
  storage: StorageKind;
  object_key: string | null;
}

/** Deletes the file a row names from the store that holds it; a row that names none has nothing to delete. Refuses when that store is not there. */
async function removeStored(ownerId: string, id: string, row: StoredFile, storeOf: StoreOf): Promise<Removal> {
  if (!row.object_key && !EXTERNAL.has(row.storage)) {
    return REMOVAL.gone;
  }
  const store = await storeOf(id);
  if (!store || (!row.object_key && store.describe().kind !== row.storage)) {
    throw refuse(409, "STORAGE_UNAVAILABLE", "The storage that holds this document is not available");
  }
  return removeOrRefuse(store, row.object_key ?? legacyObjectKey(ownerId, id, row.mime_type));
}

/**
 * Before a file takes the place of one already stored: the former copy leaves the store that holds it. The row is about to name the store
 * chosen now, and nothing would name that copy any more (krizaka-internal#8773).
 */
async function removeFormerCopy(ownerId: string, id: string, storeOf: StoreOf): Promise<void> {
  const [row] = await query<StoredFile>(
    "SELECT mime_type, storage, object_key FROM documents WHERE owner_id = $1 AND id = $2",
    [ownerId, id],
  );
  if (row) {
    await removeStored(ownerId, id, row, storeOf);
  }
}

/**
 * One deletion of a document; null when its row changed since it was read (`xmin`, PostgreSQL's version of a row): an upload or a reading
 * put a file under its key meanwhile, or an annex was attached. The row stays, and what arrived is to delete too.
 */
async function deleteOnce(ownerId: string, id: string, storeOf: StoreOf): Promise<Removal | null> {
  const [row] = await query<StoredFile & { version: string }>(
    "SELECT mime_type, storage, object_key, xmin::text AS version FROM documents WHERE owner_id = $1 AND id = $2",
    [ownerId, id],
  );
  if (!row) throw refuse(404, "NOT_FOUND", "No such document");
  const removal = await removeStored(ownerId, id, row, storeOf);
  await query(
    "DELETE FROM documents d WHERE d.owner_id = $1 AND d.id = $2 AND d.xmin::text = $3 AND NOT EXISTS (SELECT 1 FROM documents annex WHERE annex.lease_id = d.id)",
    [ownerId, id, row.version],
  );
  const [left] = await query("SELECT 1 FROM documents WHERE owner_id = $1 AND id = $2", [ownerId, id]);
  return left ? null : removal;
}

/** What the document is and holds — read in-process from its text, for nothing; personal information as counts only. */
export function insightOf(text: string, pages: number | null): DocumentInsight {
  const { total, counts } = personalInfo.scan(text);
  return {
    understanding: understanding.understand(text, { pages }),
    pii: { total, counts: counts as Record<string, number> },
  };
}

/** The upload form's « automatic » choice: the document kind follows the detected nature (never a default that is wrong). */
export function kindFromNature(natureId: string | null): DocumentKind {
  switch (natureId) {
    case "residential-lease":
      return "lease";
    case "invoice":
      return "invoice";
    case "service-contract":
      return "contract";
    default:
      return "other";
  }
}

/** Why a file is refused: the HTTP answer and the stable code the page translates (messages `console.errors.*`). */
const REFUSALS: Record<RejectReason, { status: number; code: string }> = {
  EMPTY: { status: 400, code: "EMPTY_FILE" },
  TOO_LARGE: { status: 413, code: "FILE_TOO_LARGE" },
  UNSUPPORTED_TYPE: { status: 415, code: "UNSUPPORTED_TYPE" },
  TYPE_MISMATCH: { status: 415, code: "FILE_TYPE_MISMATCH" },
  EXECUTABLE: { status: 415, code: "FILE_EXECUTABLE" },
  CORRUPT: { status: 422, code: "UNREADABLE_FILE" },
  TRUNCATED: { status: 422, code: "FILE_TRUNCATED" },
  ENCRYPTED: { status: 422, code: "FILE_ENCRYPTED" },
  TOO_MANY_PAGES: { status: 422, code: "FILE_TOO_MANY_PAGES" },
  ACTIVE_CONTENT: { status: 422, code: "FILE_ACTIVE_CONTENT" },
  ARCHIVE_BOMB: { status: 422, code: "FILE_ARCHIVE_BOMB" },
  IMAGE_TOO_LARGE: { status: 413, code: "IMAGE_TOO_LARGE" },
};

const defaultInspector = createInspector(VERIKORA_RULES);

/** The pre-flight (lib/preflight, ADR-0005): what an upload must be, decided here for nothing before anything is stored or sent to an engine. */
export async function inspectUpload(
  file: { name: string; type: string; size: number },
  bytes: Uint8Array,
  rules?: PreflightRules,
): Promise<{ fileKind: FileKind; sha256: string; pages: number | null }> {
  const outcome = await (rules ? createInspector(rules) : defaultInspector).inspect(bytes, file);
  if (outcome.kind === OUTCOME.rejected) {
    const { status, code } = REFUSALS[outcome.reason];
    throw refuse(status, code, `Refused by the pre-flight: ${outcome.reason}`, { reason: outcome.reason });
  }
  return { fileKind: outcome.fileKind, sha256: outcome.sha256, pages: outcome.pages };
}

/** A PDF, a text, a Word or an OpenDocument file (photos go through lib/photos, which hands the pre-flight a PDF made of them). */
export async function checkUpload(
  file: { name: string; type: string; size: number },
  bytes: Uint8Array,
  rules?: PreflightRules,
): Promise<{ mimeType: AcceptedType; sha256: string; pages: number | null }> {
  const { fileKind, sha256, pages } = await inspectUpload(file, bytes, rules);
  const mimeType = acceptedMimeOfKind(fileKind);
  if (!mimeType) throw refuse(415, "UNSUPPORTED_TYPE", "Photos are sent as photos, not as a file");
  return { mimeType, sha256, pages };
}

export const titleOf = (filename: string) =>
  filename
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .slice(0, 200) || "Document";
/** NFC first (a macOS name arrives decomposed: the accent is a combining mark), then keep letters, marks, digits and apostrophes. */
/** A filename that says nothing (scan, IMG_2041, a hash): the title then comes from the (normalised) first line of the text. */
export function titleFor(filename: string, text: string): string {
  const fromName = titleOf(filename);
  if (!isGenericName(fromName)) return fromName;
  const first = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length >= 4);
  return first ? first.slice(0, 120) : fromName;
}

export const safeFilename = (name: string) =>
  name
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}._ '’-]+/gu, "_")
    .slice(0, 200) || "document";

/** What a new document is subject to: kept or purged after the check (ADR-0007). Without a policy a document is kept in the database (legacy callers, tests). */
export interface StoragePolicy {
  keep: boolean;
  /** Where a KEPT document goes (nothing, Krizaka's or the owner's own cloud). */
  store: DocumentFileStore;
  /** Where the bytes of every other document wait for their purge (ADR-0012): null when the deployment has none (production without a store: uploads are refused, 503). A folder when absent (tests, laptops). */
  working?: DocumentFileStore | null;
  /** The store that holds a document already there: a file dropped again after a failed reading replaces its first copy. Refused when absent. */
  storeOf?: StoreOf;
  now: Date;
  purgeAfterHours: number;
  /** The installation's tenant id (`documentsTenant()`, read at the edge): the first segment of every new object key. */
  tenant: string;
  /** The pre-flight rules as configured (limits an administrator set); the product's own when absent. */
  rules?: PreflightRules;
}

/** The text of a document that has no text layer — read only if the document is new (a duplicate is never read twice). */
export type TextReader = () => Promise<{
  text: string;
  source: TextSource;
  /** The file to keep instead of the one received (photos: the same pages with their recognised words as an invisible text layer). */ file?: Uint8Array;
}>;

/** What the isolated PDF reader's failures say to the person: too long, too heavy to read in time, or simply not readable. */
export function extractionRefusal(error: ExtractionError): HttpError {
  switch (error.code) {
    case "TOO_MANY_PAGES":
      return refuse(422, "FILE_TOO_MANY_PAGES", "Refused: too many pages");
    case "TIMEOUT":
    case "MEMORY":
      return refuse(422, "FILE_TOO_COMPLEX", "Refused: this PDF is too heavy to read within the limits");
    default:
      return refuse(422, "UNREADABLE_FILE", "This PDF cannot be opened");
  }
}

/** The text of a new document: from the reader given (a photo), or from its text layer; an unreadable file is a 422. */
async function readNewDocument(
  mimeType: AcceptedType,
  bytes: Uint8Array,
  pages: number | null,
  textOf?: TextReader,
): Promise<{ read: { text: string; pages: number | null }; source: TextSource | null; file?: Uint8Array }> {
  try {
    if (!textOf) return { read: await readText(mimeType, bytes), source: null };
    const recognised = await textOf();
    return {
      read: { text: recognised.text, pages },
      source: recognised.source,
      ...(recognised.file ? { file: recognised.file } : {}),
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof ExtractionError) throw extractionRefusal(error);
    throw refuse(422, "UNREADABLE_FILE", "This PDF cannot be opened");
  }
}

/** Writes the document's row: restores a purged duplicate in place, or inserts a new one. The bytes are not in it: `object_key` names where they go (ADR-0012). */
async function saveDocumentRow(args: {
  ownerId: string;
  id: string;
  existing: boolean;
  file: {
    filename: string;
    mimeType: AcceptedType;
    kind: DocumentKind;
    kindNamed: boolean;
    sha256: string;
    sourceSha256: string | null;
    pages: number | null;
    sizeBytes: number;
  };
  key: string;
  text: string;
  where: StorageKind;
  deadline: Date | null;
  source: TextSource | null;
  extraction: "queued" | "done";
}): Promise<DocumentRow> {
  const { ownerId, id, existing, file, key, text, where, deadline, source, extraction } = args;
  const [row] = existing
    ? await query<DocumentRow>(
        `WITH d AS (UPDATE documents SET content = ''::bytea, object_key = $3, text = $4, storage = $5, retain_until = $6, keep_consent_at = NULL, text_source = $7, extraction = $8, extraction_error = NULL, extraction_at = now(), sha256 = $9, source_sha256 = $10, kind = CASE WHEN $12 THEN $11 ELSE kind END, kind_named = kind_named OR $12 WHERE owner_id = $1 AND id = $2 RETURNING *) SELECT ${SUMMARY_COLUMNS} FROM d`,
        [
          ownerId,
          id,
          key,
          text,
          where,
          deadline,
          source,
          extraction,
          file.sha256,
          file.sourceSha256,
          file.kind,
          file.kindNamed,
        ],
      )
    : await query<DocumentRow>(
        `WITH d AS (
           INSERT INTO documents (id, owner_id, title, filename, mime_type, kind, size_bytes, sha256, pages, content, object_key, text, storage, retain_until, text_source, extraction, source_sha256, kind_named)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ''::bytea, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING *)
         SELECT ${SUMMARY_COLUMNS} FROM d`,
        [
          id,
          ownerId,
          titleFor(file.filename, text),
          file.filename,
          file.mimeType,
          file.kind,
          file.sizeBytes,
          file.sha256,
          file.pages,
          key,
          text,
          where,
          deadline,
          source,
          extraction,
          file.sourceSha256,
          file.kindNamed,
        ],
      );
  return row!;
}

/** Puts the bytes in their store under the row's key; if it does not answer, the new row goes away (a restored one goes back to purged) and the upload is refused (502). */
async function putBytes(
  target: DocumentFileStore,
  doc: { id: string; key: string; mimeType: AcceptedType; bytes: Uint8Array; existing: boolean },
): Promise<void> {
  try {
    await target.put(doc.key, doc.bytes, { contentType: doc.mimeType });
  } catch {
    if (doc.existing)
      await query(
        "UPDATE documents SET object_key = NULL, text = '', retain_until = NULL, storage = 'none', extraction = 'done' WHERE id = $1",
        [doc.id],
      );
    else
      await query(
        "DELETE FROM documents WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM analyses WHERE document_id = $1)",
        [doc.id],
      );
    throw refuse(502, "STORAGE_UNAVAILABLE", "The storage that keeps documents did not answer");
  }
  // Deleted while its bytes were on their way: nothing names them any more, so they go too. Writing the row tells a deletion under way
  // that a file has just arrived: it deletes it again (`deleteOnce`).
  const [held] = await query(
    "UPDATE documents SET object_key = object_key WHERE id = $1 AND object_key = $2 RETURNING id",
    [doc.id, doc.key],
  );
  if (!held) {
    await removeOrRefuse(target, doc.key);
    throw refuse(404, "NOT_FOUND", "This document was deleted during its upload");
  }
}

/**
 * Whose store the bytes go to, and which provider, written before they leave: a deletion that runs during the upload then looks for the
 * file where it lands. The provider is the default one of the documents for Krizaka's store (ADR-005), none for the owner's own cloud.
 */
async function recordHolder(policy: StoragePolicy, where: StorageKind, id: string): Promise<void> {
  const owner = EXTERNAL.has(where) && policy.store.describe().owner === "workspace" ? "workspace" : "krizaka";
  await query(
    "UPDATE documents SET storage_owner = $2, provider_id = CASE WHEN $2 = 'krizaka' THEN (SELECT provider_id FROM storage.default_provider WHERE scope = 'org' AND data_kind = 'documents') END WHERE id = $1",
    [id, owner],
  );
}

/** A keep is a consent: its day is recorded once the bytes are stored. */
const recordKeep = (policy: StoragePolicy, id: string) =>
  query("UPDATE documents SET keep_consent_at = COALESCE(keep_consent_at, $2) WHERE id = $1", [id, policy.now]);

/** The kind asked for; for « auto », what the text turns out to be — « other » while a deferred document's text is still to be read. */
function chooseKind(
  requested: DocumentKind | "auto",
  deferred: boolean,
  read: { text: string; pages: number | null },
): DocumentKind {
  if (requested !== "auto") return requested;
  if (deferred) return "other";
  return kindFromNature(understanding.understand(read.text, { pages: read.pages }).nature?.id ?? null);
}

/** Every document's bytes live in a store from the first moment (ADR-0012): the owner's or Krizaka's for a kept one, the working store otherwise. Production without one refuses. */
function storeForBytes(policy: StoragePolicy | undefined, where: StorageKind): DocumentFileStore {
  const working = policy?.working === undefined ? localStore() : policy.working;
  const target = EXTERNAL.has(where) && policy ? policy.store : working;
  if (!target) throw refuse(503, "STORAGE_UNAVAILABLE", "No storage is configured for documents");
  return target;
}

/** What a new drop holds and how it is named by its hash. Deferred (the upload route): its text is still to read, an isolated worker reads it after the answer (verikora#21). */
async function readDrop(
  drop: { mimeType: AcceptedType; bytes: Uint8Array; sha256: string; pages: number | null },
  deferred: boolean,
  textOf?: TextReader,
) {
  const { mimeType, bytes, sha256, pages } = drop;
  const received = { content: bytes, sha256, sourceSha256: null };
  if (deferred) return { ...received, read: { text: "", pages }, source: null };
  const { read, source, file } = await readNewDocument(mimeType, bytes, pages, textOf);
  if (!file) return { ...received, read, source };
  // The file kept is the one received, unless the reader made a richer one of it (photos: with their words as an invisible text layer).
  return { content: file, sha256: createHash("sha256").update(file).digest("hex"), sourceSha256: sha256, read, source };
}

/** The stores a former copy may be in: the policy's own, or the one store of a call without a policy. */
const storesOf = (policy: StoragePolicy | undefined, target: DocumentFileStore) =>
  policy ? (policy.storeOf ?? noStore) : async () => target;

export async function storeDocument(
  ownerId: string,
  file: { name: string; type: string; size: number },
  bytes: Uint8Array,
  requested: DocumentKind | "auto",
  policy?: StoragePolicy,
  textOf?: TextReader,
  options: {
    defer?: boolean;
    /** False: a file already sent stays « already sent » once erased (an applicant's link); by default an erased document is restored by a new drop. */
    restoreErased?: boolean;
  } = {},
): Promise<{
  summary: DocumentSummary;
  duplicate: boolean;
  /** The store that holds its bytes, for a new one. */
  heldBy?: DocumentFileStore;
  finish?: () => Promise<void>;
}> {
  const { mimeType, sha256, pages } = await checkUpload(file, bytes, policy?.rules);
  const where = policy ? storageFor(policy.keep, policy.store.describe()) : "database";
  const target = storeForBytes(policy, where);
  const [existing] = await query<DocumentRow & { purged: boolean }>(
    `SELECT ${SUMMARY_COLUMNS}, (d.storage = 'none' AND d.object_key IS NULL AND octet_length(d.content) = 0 AND d.text = '') AS purged FROM documents d WHERE d.owner_id = $1 AND (d.sha256 = $2 OR d.source_sha256 = $2)`,
    [ownerId, sha256],
  );
  // The same file again: reused while it is there. Once erased it is restored below, with this drop's choice and its reports still attached (krizaka-internal#8476); one whose reading failed is read again.
  const restored = existing?.purged === true && (where !== "none" || options.restoreErased !== false);
  if (existing && existing.extraction !== "failed" && !restored) {
    return { summary: summary(await nameDuplicate(ownerId, existing, requested)), duplicate: true };
  }
  const filename = safeFilename(file.name);
  const deadline = where === "none" && policy ? purgeDeadline(policy.now, policy.purgeAfterHours) : null;
  const deferred = options.defer === true;
  const { read, source, content, ...hashes } = await readDrop({ mimeType, bytes, sha256, pages }, deferred, textOf);
  const kind = chooseKind(requested, deferred, read);
  // The row first, with the key its bytes will have, then the bytes: no object is ever unowned (ADR-0012). They stay until the check has run, or the person's choice ends.
  const id = existing?.id ?? randomUUID();
  const key = objectKey(policy?.tenant ?? DEV_TENANT, ownerId, id, mimeType);
  if (existing) {
    await removeFormerCopy(ownerId, id, storesOf(policy, target));
  }
  const row = await saveDocumentRow({
    ownerId,
    id,
    existing: !!existing,
    file: {
      filename,
      mimeType,
      kind,
      kindNamed: namesKind(requested),
      ...hashes,
      pages: read.pages,
      sizeBytes: content.length,
    },
    key,
    text: read.text,
    where,
    deadline,
    source,
    extraction: deferred ? "queued" : "done",
  });
  if (policy) await recordHolder(policy, where, id);
  await putBytes(target, { id, key, mimeType, bytes: content, existing: !!existing });
  if (policy && where !== "none") await recordKeep(policy, id);
  return {
    summary: summary(row),
    duplicate: false,
    heldBy: target,
    ...(deferred
      ? {
          finish: () =>
            finishExtraction({
              ownerId,
              id: row.id,
              filename,
              mimeType,
              requested,
              bytes,
              pages,
              restored,
              ...(textOf ? { textOf, keptIn: { store: target, key } } : {}),
            }),
        }
      : {}),
  };
}

/** The code a failed deferred reading keeps on the row: a reader's own refusal (OCR_FAILED), the PDF worker's, else « unreadable ». */
function failureCode(error: unknown): string {
  const refusal = error instanceof ExtractionError ? extractionRefusal(error) : error;
  return refusal instanceof HttpError ? codeOf(refusal, "UNREADABLE_FILE") : "UNREADABLE_FILE";
}

/**
 * Puts the richer file in place of the stored one while the document still holds it: it may have been erased or purged during the reading.
 * A deletion that runs during the write empties the row: the file just written is then deleted too (krizaka-internal#8153).
 */
async function replaceFile(args: {
  ownerId: string;
  id: string;
  mimeType: AcceptedType;
  file: Uint8Array;
  keptIn: { store: DocumentFileStore; key: string };
}): Promise<void> {
  const { ownerId, id, mimeType, file, keptIn } = args;
  const find = () =>
    query<{ screening_id: string | null }>(
      "SELECT screening_id FROM documents WHERE owner_id = $1 AND id = $2 AND object_key = $3",
      [ownerId, id, keptIn.key],
    );
  const replace = async () => {
    const [still] = await find();
    if (!still) {
      return;
    }
    await keptIn.store.put(keptIn.key, file, { contentType: mimeType });
    const [kept] = await query(
      "UPDATE documents SET size_bytes = $3, source_sha256 = sha256, sha256 = $4 WHERE owner_id = $1 AND id = $2 AND object_key = $5 RETURNING id",
      [ownerId, id, file.length, createHash("sha256").update(file).digest("hex"), keptIn.key],
    );
    if (!kept) {
      await keptIn.store.delete(keptIn.key);
    }
  };
  const [document] = await find();
  await (document?.screening_id ? withApplicationDocuments(document.screening_id, replace) : replace());
}

/** The text of a deferred document: its reader's (photos; the richer file it made replaces the stored one), else the isolated PDF worker's. */
async function readDeferred(
  args: Parameters<typeof finishExtraction>[0],
): Promise<{ text: string; pages: number | null; source: TextSource | null }> {
  const { ownerId, id, mimeType, bytes, textOf, keptIn } = args;
  if (!textOf) {
    return { ...(await readText(mimeType, bytes)), source: null };
  }
  const recognised = await textOf();
  if (recognised.file && keptIn) {
    await replaceFile({ ownerId, id, mimeType, file: recognised.file, keptIn });
  }
  return { text: recognised.text, pages: args.pages ?? null, source: recognised.source };
}

/**
 * Reads the text of a deferred document in the isolated worker and completes its row: the text, the pages, the kind it turns out
 * to be (when the person left it to Verikora) and the title. A failure is kept on the row, with the code the page translates.
 */
export async function finishExtraction(args: {
  ownerId: string;
  id: string;
  filename: string;
  mimeType: AcceptedType;
  requested: DocumentKind | "auto";
  bytes: Uint8Array;
  /** Photos: the reader of their text (it replaces the PDF reader), the pages already known, and where the richer file it may make replaces the stored one. */
  pages?: number | null;
  textOf?: TextReader;
  keptIn?: { store: DocumentFileStore; key: string };
  /** An erased document dropped again: the name and the type it already has are a person's, or the same reading's; they stay. */
  restored?: boolean;
}): Promise<void> {
  const { ownerId, id, filename, requested, restored = false } = args;
  await query(
    "UPDATE documents SET extraction = 'running', extraction_at = now() WHERE owner_id = $1 AND id = $2 AND extraction = 'queued'",
    [ownerId, id],
  );
  try {
    const read = await readDeferred(args);
    const kind =
      requested === "auto"
        ? kindFromNature(understanding.understand(read.text, { pages: read.pages }).nature?.id ?? null)
        : requested;
    // A document purged during the reading keeps no text: only the reading ends. A type a person named, before or meanwhile, is never read over.
    await query(
      `UPDATE documents SET text = CASE WHEN ${HOLDS_BYTES} THEN $3 ELSE text END, pages = $4, kind = CASE WHEN kind_named OR ($8 AND kind <> 'other') THEN kind ELSE $5 END, title = CASE WHEN $9 OR NOT ${HOLDS_BYTES} THEN title ELSE $6 END, text_source = COALESCE($7, text_source), extraction = 'done', extraction_error = NULL, extraction_at = now() WHERE owner_id = $1 AND id = $2 AND extraction IN ('queued', 'running')`,
      [
        ownerId,
        id,
        read.text,
        read.pages,
        kind,
        titleFor(filename, read.text),
        read.source,
        restored && requested === "auto",
        restored,
      ],
    );
  } catch (error) {
    const code = failureCode(error);
    // The page only says « unreadable »: the cause (a worker failure, a value the database refused) is read here, by document id (krizaka-internal#4028).
    // A refused reading carries the photo's origin (device, software, day): its code and decision are logged, never the object.
    logError(
      `document ${id}: extraction failed as ${code}`,
      error instanceof ReadingRefused ? (error.source.reading ?? null) : error,
    );
    // A reading the check refused keeps its decision (the failed check named, never the image): the workspace lists the document for a human.
    await query(
      "UPDATE documents SET extraction = 'failed', extraction_error = $3, extraction_at = now(), text_source = COALESCE($4, text_source) WHERE owner_id = $1 AND id = $2 AND extraction IN ('queued', 'running')",
      [ownerId, id, code, error instanceof ReadingRefused ? error.source : null],
    );
  }
}

export const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
