import type { Query } from "@krizaka/db";

import { APPLICATION_ERASED, CONSENT_PURPOSE, type ConsentPurpose } from "./applicant-file-rules";
import { audit } from "./audit";
import { query, transaction, withBlockingLock } from "./db";
import { DELETION_RULE, HELD_COLUMNS, type HeldRow, recordDeletionReceipt } from "./deletion-receipt";
import { deleteDocument, isUuid } from "./documents";
import { refuse } from "./http";
import type { DocumentFileStore } from "./storage/port";

/*
 * The applicant's consent (verikora#131, Loi 25). The subject is the APPLICATION (a screening row, one per applicant and
 * landlord request); consent is recorded per purpose, with the notice version the applicant was shown, the date and the
 * means. Withdrawal stops further checks; erasure deletes what was kept. The purposes are the engine's external-check
 * purposes (sovkora-engine `CheckPurpose`: COURT_RECORDS, CREDIT) plus DOCUMENT_CHECK, the analysis of the document itself,
 * and DOCUMENT_KEEP, the keeping of the applicant file's documents until the manager's decision (verikora#127).
 */

export { CONSENT_PURPOSE, type ConsentPurpose };
export const CONSENT_PURPOSES = Object.values(CONSENT_PURPOSE) as ConsentPurpose[];

/** The version of the notice (messages `applicant.notice`). Changing the text changes this, and a consent to an old one is refused. */
export const NOTICE_VERSION = "2026-10-30.1";
/** The application status once erased: defined with the file's pure rules, which the browser reads too. */
export { APPLICATION_ERASED };
/** How consent was given: the applicant's own form, on the link they received. */
export const CONSENT_MEANS = { WEB_FORM: "web-form" } as const;

/** The consent purposes a set of check types needs: each type names the engine purpose it runs under (data, verikora#132). */
export const purposesOfTypes = (types: readonly { purpose: string }[]): ConsentPurpose[] => [
  ...new Set(
    types
      .map((t) => t.purpose)
      .filter((p): p is ConsentPurpose => p === CONSENT_PURPOSE.COURT_RECORDS || p === CONSENT_PURPOSE.CREDIT),
  ),
];

/** Pure: is a purpose granted in a list of active purposes? */
export const hasConsent = (active: readonly string[], purpose: ConsentPurpose): boolean => active.includes(purpose);

/** Refuses the purpose unless the application has an active consent for it. Enforced in the services, never only in a route. */
export async function requireConsent(screeningId: string, purpose: ConsentPurpose): Promise<void> {
  const [row] = await query(
    "SELECT 1 FROM application_consents WHERE screening_id = $1 AND purpose = $2 AND withdrawn_at IS NULL",
    [screeningId, purpose],
  );
  if (!row) {
    throw refuse(403, "CONSENT_REQUIRED", "The applicant has not consented to this purpose", { purpose });
  }
}

/** The purposes an application has active right now. */
export async function activeConsents(screeningId: string): Promise<ConsentPurpose[]> {
  const rows = await query<{ purpose: ConsentPurpose }>(
    "SELECT purpose FROM application_consents WHERE screening_id = $1 AND withdrawn_at IS NULL",
    [screeningId],
  );
  return rows.map((r) => r.purpose);
}

/** What a page shows and sends back: the purposes active now, and how many consents of the application were withdrawn so far. */
export interface ConsentState {
  active: ConsentPurpose[];
  withdrawals: number;
}

/** The consents of an application as they stand, read at one instant. */
export async function consentState(screeningId: string): Promise<ConsentState> {
  const [row] = await query<ConsentState>(
    "SELECT coalesce(array_agg(purpose) FILTER (WHERE withdrawn_at IS NULL), '{}') AS active, count(withdrawn_at)::int AS withdrawals FROM application_consents WHERE screening_id = $1",
    [screeningId],
  );
  return row!;
}

/** One change of an application's consents at a time: its row is held until the change is recorded. An erased one is not found. */
const HOLD_APPLICATION = "SELECT id FROM screenings WHERE id = $1 AND status <> $2 FOR NO KEY UPDATE";

/** What is recorded with a consent, and the count of withdrawals its page had read. */
interface GivenConsent {
  noticeVersion: string;
  means: string;
  priceCents?: number;
  currency?: string;
  payer?: string;
  withdrawalsSeen?: number;
}

/** Writes the consent once the application is held, so the withdrawals counted are all those recorded before it. */
async function recordConsent(
  tx: Query,
  screeningId: string,
  purpose: ConsentPurpose,
  input: GivenConsent,
  now: Date,
): Promise<boolean> {
  const [held] = await tx(HOLD_APPLICATION, [screeningId, APPLICATION_ERASED]);
  if (!held) {
    return false;
  }
  if (input.withdrawalsSeen !== undefined) {
    const [withdrawn] = await tx<{ n: number }>(
      "SELECT count(withdrawn_at)::int AS n FROM application_consents WHERE screening_id = $1",
      [screeningId],
    );
    if (withdrawn!.n > input.withdrawalsSeen) {
      throw refuse(409, "CONSENT_OUTDATED", "A consent was withdrawn since this page was read");
    }
  }
  const { noticeVersion, means, priceCents = null, currency = null, payer = null } = input;
  const rows = await tx<{ id: string }>(
    "INSERT INTO application_consents (screening_id, purpose, notice_version, means, granted_at, price_cents, currency, payer) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (screening_id, purpose) WHERE withdrawn_at IS NULL DO NOTHING RETURNING id",
    [screeningId, purpose, noticeVersion, means, now, priceCents, currency, payer],
  );
  return rows.length > 0;
}

/**
 * Records a consent. The notice version must be the current one; a repeat of an active consent changes nothing. An erased
 * application takes none. `withdrawalsSeen` is the count the person's page had read (krizaka-internal#8153): a withdrawal
 * recorded since then is what they asked last, so the consent is refused. A screening's request takes one answer and gives none.
 */
export async function grantConsent(
  screeningId: string,
  purpose: ConsentPurpose,
  input: GivenConsent,
  now: Date,
  headers?: Headers,
): Promise<boolean> {
  if (input.noticeVersion !== NOTICE_VERSION) {
    throw refuse(409, "NOTICE_CHANGED", "The notice changed: read it again before consenting", {
      noticeVersion: NOTICE_VERSION,
    });
  }
  const granted = await transaction((tx) => recordConsent(tx, screeningId, purpose, input, now));
  if (granted) {
    await audit({
      action: "consent.granted",
      actorId: null,
      actorLabel: "applicant",
      targetId: screeningId,
      detail: {
        purpose,
        noticeVersion: input.noticeVersion,
        means: input.means,
        priceCents: input.priceCents ?? null,
        payer: input.payer ?? null,
      },
      headers,
    });
  }
  return granted;
}

/**
 * Withdraws a consent: no further check of that purpose runs. A pending request is declined and a result already held for it
 * is deleted (for the check purposes); a document purpose only stops its analyses.
 */
export async function withdrawConsent(
  screeningId: string,
  purpose: ConsentPurpose,
  now: Date,
  headers?: Headers,
): Promise<boolean> {
  const rows = await transaction(async (tx) => {
    await tx(HOLD_APPLICATION, [screeningId, APPLICATION_ERASED]);
    return tx<{ id: string }>(
      "UPDATE application_consents SET withdrawn_at = $3 WHERE screening_id = $1 AND purpose = $2 AND withdrawn_at IS NULL RETURNING id",
      [screeningId, purpose, now],
    );
  });
  if (!rows.length) {
    return false;
  }
  // Only the check purposes decline a pending request or delete a held result; the document purposes stop their analyses only.
  if (purpose === CONSENT_PURPOSE.COURT_RECORDS || purpose === CONSENT_PURPOSE.CREDIT) {
    await query("UPDATE screenings SET status = 'declined' WHERE id = $1 AND status = 'requested'", [screeningId]);
    await query(
      "UPDATE screenings SET result = NULL, result_expires_at = NULL, contest_comment = NULL, purged_at = $2 WHERE id = $1 AND result IS NOT NULL",
      [screeningId, now],
    );
    await query("DELETE FROM screening_checks WHERE screening_id = $1", [screeningId]);
  }
  await audit({
    action: "consent.withdrawn",
    actorId: null,
    actorLabel: "applicant",
    targetId: screeningId,
    detail: { purpose },
    headers,
  });
  return true;
}

/**
 * The upload gate: a document for an application is accepted only from the landlord who asked for it, and only with the
 * DOCUMENT_CHECK consent. Refused before any byte is stored.
 */
export async function assertUploadForApplication(ownerId: string, screeningId: string): Promise<void> {
  if (!isUuid(screeningId)) {
    throw refuse(404, "NOT_FOUND", "No such application");
  }
  const [app] = await query<{ landlord_id: string; status: string }>(
    "SELECT landlord_id, status FROM screenings WHERE id = $1",
    [screeningId],
  );
  if (app?.landlord_id !== ownerId) {
    throw refuse(404, "NOT_FOUND", "No such application");
  }
  if (app.status === APPLICATION_ERASED) {
    throw refuse(410, "APPLICATION_ERASED", "This application was erased");
  }
  await requireConsent(screeningId, CONSENT_PURPOSE.DOCUMENT_CHECK);
}

/** The documents of an application change one at a time: an upload and an erasure that meet run one after the other (krizaka-internal#8153). */
export const withApplicationDocuments = <T>(screeningId: string, work: () => Promise<T>): Promise<T> =>
  withBlockingLock(`applicant-file:${screeningId}`, work);

/** Links an uploaded document to its application, as `attachUnderLock`, for a caller that does not hold its documents. */
export const attachToApplication = (...args: Parameters<typeof attachUnderLock>): Promise<void> =>
  withApplicationDocuments(args[2], () => attachUnderLock(...args));

/**
 * Links an uploaded document to its application, then re-checks the consent: a withdrawal or an erasure during the upload
 * deletes it. Runs inside `withApplicationDocuments`.
 */
export async function attachUnderLock(
  ownerId: string,
  documentId: string,
  screeningId: string,
  store?: DocumentFileStore,
): Promise<void> {
  await query("UPDATE documents SET screening_id = $3 WHERE id = $1 AND owner_id = $2", [
    documentId,
    ownerId,
    screeningId,
  ]);
  try {
    await requireConsent(screeningId, CONSENT_PURPOSE.DOCUMENT_CHECK);
  } catch (error) {
    await deleteDocument(ownerId, documentId, store);
    throw error;
  }
}

/** The analysis gate: a document of an application runs a check only while its DOCUMENT_CHECK consent stands. */
export async function assertAnalysisAllowed(screeningId: string | null): Promise<void> {
  if (screeningId) {
    await requireConsent(screeningId, CONSENT_PURPOSE.DOCUMENT_CHECK);
  }
}

/**
 * Erasure, asked by the applicant: every document of the application and its reports are deleted now, the consents are
 * withdrawn, and the application keeps no personal field (name, e-mail, result). The audit line names no one. An upload under
 * way ends first, and its document is deleted with the others; one that comes after is refused.
 */
export const eraseApplication = (...args: Parameters<typeof eraseUnderLock>): Promise<{ documents: number }> =>
  withApplicationDocuments(args[0], () => eraseUnderLock(...args));

async function eraseUnderLock(
  screeningId: string,
  ownerId: string,
  store: DocumentFileStore | undefined,
  now: Date,
  headers?: Headers,
): Promise<{ documents: number }> {
  const docs = await query<HeldRow>(`SELECT ${HELD_COLUMNS} FROM documents WHERE screening_id = $1 AND owner_id = $2`, [
    screeningId,
    ownerId,
  ]);
  for (const d of docs) {
    // deleteDocument deletes from the store first and throws when it does not answer: no receipt for an object still there.
    await deleteDocument(ownerId, d.id, store);
    await recordDeletionReceipt(query, d, DELETION_RULE.applicantRequest, now);
  }
  // The file is marked first, then its consents are withdrawn, as one: a consent that arrives now is withdrawn too, or refused.
  await transaction(async (tx) => {
    await tx(
      "UPDATE screenings SET status = 'erased', tenant_name = '', tenant_email = $2, result = NULL, result_expires_at = NULL, contest_comment = NULL, purged_at = $3 WHERE id = $1 AND status <> 'erased'",
      [screeningId, `erased+${screeningId}@erased.invalid`, now],
    );
    await tx("UPDATE application_consents SET withdrawn_at = $2 WHERE screening_id = $1 AND withdrawn_at IS NULL", [
      screeningId,
      now,
    ]);
  });
  await query("DELETE FROM screening_checks WHERE screening_id = $1", [screeningId]);
  await audit({
    action: "applicant.erased",
    actorId: null,
    actorLabel: "applicant",
    targetId: screeningId,
    detail: { documents: docs.length },
    headers,
  });
  return { documents: docs.length };
}
