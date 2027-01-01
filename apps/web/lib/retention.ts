import { STORAGE_KIND, type StorageKind, storedExtension } from "@verikora/core";
import { addHours } from "date-fns";
import type { QueryResultRow } from "pg";

import { audit } from "./audit";
import {
  DELETION_RULE,
  type DeletionRule,
  HELD_COLUMNS,
  type HeldRow,
  recordDeletionReceipt,
} from "./deletion-receipt";
import { noHolder, type ObjectHolder, type Removal, removeObject } from "./document-objects";
import type { DocumentStoreDescriptor } from "./storage/port";
import { TENANT_ID } from "./tenant";

/**
 * Keep or purge (ADR-0007). By default a document is NOT kept: once its check has run, its file and its text are purged and
 * only the report stays. The person chooses « conserver » to keep it — on the configured store (Bunny in development, S3), or
 * in Krizaka's database when none is configured. A document that is never checked is purged after a window (configuration).
 */
export type Query = <T extends QueryResultRow>(text: string, values?: unknown[]) => Promise<T[]>;

/** The stores that hold a document's file outside the database. */
export const EXTERNAL = new Set<StorageKind>([STORAGE_KIND.bunny, STORAGE_KIND.s3, STORAGE_KIND.cloud]);

/** Where a new document goes, from the person's choice and the store configured now. */
export function storageFor(keep: boolean, active: DocumentStoreDescriptor): StorageKind {
  if (!keep) {
    return STORAGE_KIND.none;
  }
  return EXTERNAL.has(active.kind) ? active.kind : STORAGE_KIND.database;
}

/**
 * The object key of a new document, in the Kridoc space layout: `tenants/<tenant>/users/<owner>/documents/<document>/original.<ext>`.
 * The only function that builds a key; the tenant is the installation's setting (`documentsTenant`), never a request's value.
 */
export const objectKey = (tenant: string, owner: string, document: string, mimeType: string) => {
  if (!TENANT_ID.test(tenant)) {
    throw new Error("The documents tenant id is not valid");
  }
  return `tenants/${tenant}/users/${owner}/documents/${document}/original.${storedExtension(mimeType)}`.toLowerCase();
};

/** The key a document kept before the Kridoc layout has (`<owner>/<document>/original.<ext>`): for rows that hold no `object_key` only, never for a new document. */
export const legacyObjectKey = (owner: string, document: string, mimeType: string) =>
  `${owner}/${document}/original.${storedExtension(mimeType)}`.toLowerCase();

/** When a not-kept document that was never checked is purged. */
export const purgeDeadline = (now: Date, hours: number): Date => addHours(now, hours);

/** The SQL that says a row still holds bytes: in the store (`object_key`, ADR-0012) or in the legacy column. */
export const HOLDS_BYTES = "(object_key IS NOT NULL OR octet_length(content) > 0)";

// @fixed: a reading replaces a document's file once, so the second round meets no other; the third is a margin
export const PURGE_ROUNDS = 3;

/**
 * Empties the rows whose file is still the one that was read, and deleted from its store: a reading that ended meanwhile wrote a richer
 * file under the same key, so its row stays whole and the caller deletes again (krizaka-internal#8153). Returns the ids emptied.
 */
export async function emptyRows(
  q: Query,
  rows: readonly Pick<HeldRow, "id" | "sha256" | "source_sha256">[],
  scope = "TRUE",
): Promise<string[]> {
  if (rows.length === 0) {
    return [];
  }
  const emptied = await q<{ id: string }>(
    `UPDATE documents d SET content = ''::bytea, text = '', object_key = NULL, retain_until = NULL, storage = 'none'
     FROM unnest($1::uuid[], $2::text[], $3::text[]) AS seen(id, sha256, source_sha256)
     WHERE d.id = seen.id AND d.sha256 = seen.sha256 AND d.source_sha256 IS NOT DISTINCT FROM seen.source_sha256 AND ${scope} RETURNING d.id`,
    [rows.map((r) => r.id), rows.map((r) => r.sha256), rows.map((r) => r.source_sha256)],
  );
  return emptied.map((r) => String(r.id));
}

/** Purges what the condition selects, again for a document whose file was replaced meanwhile. Returns the ids purged. */
async function purgeWhere(...args: Parameters<typeof purgeOnce>): Promise<string[]> {
  const purged: string[] = [];
  for (let round = 0; round < PURGE_ROUNDS; round += 1) {
    const { ids, replaced } = await purgeOnce(...args);
    purged.push(...ids);
    if (!replaced) {
      break;
    }
  }
  return purged;
}

/**
 * Purges the not-kept documents the condition selects: the stored file is deleted FIRST (ADR-0012), then the row loses its key, its
 * file and its text; one audit row per document. A file whose store does not answer (or that no store was given for) keeps its row and
 * its deadline: the next sweep retries it. `replaced` says that a file changed during the purge, so its row was left whole.
 */
async function purgeOnce(
  q: Query,
  condition: string,
  values: unknown[],
  holder: ObjectHolder,
  record: (id: string) => Promise<void>,
  receipt: { rule: DeletionRule; now?: Date },
  scope = "storage = 'none'",
): Promise<{ ids: string[]; replaced: boolean }> {
  const candidates = await q<HeldRow & { storage_owner: string }>(
    `SELECT ${HELD_COLUMNS}, storage_owner FROM documents WHERE ${scope} AND ${condition} AND (${HOLDS_BYTES} OR text <> '')`,
    values,
  );
  const held = new Map<string, { row: HeldRow; removal: Removal }>();
  for (const c of candidates) {
    const removal = await removeObject(c, holder);
    if (!removal) {
      continue;
    }
    held.set(c.id, { row: c, removal });
  }
  const ids = await emptyRows(
    q,
    [...held.values()].map((h) => h.row),
    scope,
  );
  // The purge is verifiable: one audit row per document (the file and its text go; the hash, the report and the signed certificate stay).
  for (const id of ids) {
    await record(id);
    // The receipt comes last: the store confirmed the object gone (above) and the row is emptied.
    const { row, removal } = held.get(id)!;
    await recordDeletionReceipt(q, row, receipt.rule, receipt.now, removal);
  }
  return { ids, replaced: ids.length < held.size };
}

/** Purges one not-kept document: its file and its text go, its title, hash and reports stay. True when something was purged. */
export async function purgeDocument(
  q: Query,
  documentId: string,
  reason = "after-check",
  holder: ObjectHolder = noHolder,
  now?: Date,
): Promise<boolean> {
  const purged = await purgeWhere(
    q,
    "id = $1",
    [documentId],
    holder,
    (id) =>
      audit({ action: "document.purged", actorId: null, actorLabel: "retention", targetId: id, detail: { reason } }),
    { rule: DELETION_RULE.afterCheck, now },
  );
  return purged.length > 0;
}

/**
 * After a check: purges the document when it is not kept, no other check of it is still running and no batch row is still
 * waiting to check it (verikora#250: one lease listed for compliance and for authenticity is one document).
 */
export async function purgeIfDone(q: Query, documentId: string, holder: ObjectHolder = noHolder): Promise<boolean> {
  const running = await q(
    "SELECT 1 FROM analyses WHERE document_id = $1 AND status = 'running' UNION ALL SELECT 1 FROM batch_items WHERE document_id = $1 AND state = 'pending' LIMIT 1",
    [documentId],
  );
  return running.length === 0 && (await purgeDocument(q, documentId, "after-check", holder));
}

/** The one-year class (Law 25, s. 11): documents kept past the decision whose year has passed (the manager's choice at the close). */
const DECISION_YEAR = "retention_policy = 'one-year-after-decision'";

/** The sweep: not-kept documents past their deadline (never checked), and documents kept a year past the decision whose year is up. Returns how many were purged. */
export async function purgeExpired(q: Query, now: Date, holder: ObjectHolder = noHolder): Promise<number> {
  const purged = await purgeWhere(
    q,
    "retain_until IS NOT NULL AND retain_until <= $1",
    [now],
    holder,
    (id) =>
      audit({
        action: "document.purged",
        actorId: null,
        actorLabel: "retention",
        targetId: id,
        detail: { reason: "window" },
      }),
    { rule: DELETION_RULE.window, now },
  );
  const afterDecision = await purgeWhere(
    q,
    "retain_until IS NOT NULL AND retain_until <= $1",
    [now],
    holder,
    (id) =>
      audit({
        action: "document.purged",
        actorId: null,
        actorLabel: "retention",
        targetId: id,
        detail: { reason: "one-year-after-decision" },
      }),
    { rule: DELETION_RULE.oneYearAfterDecision, now },
    DECISION_YEAR,
  );
  return purged.length + afterDecision.length;
}
