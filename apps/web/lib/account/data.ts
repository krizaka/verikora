import type { CloudOwner, StorageKind } from "@verikora/core";
import type { QueryResultRow } from "pg";

import type { ObjectHolder } from "../document-objects";
import { deleteListed } from "../documents";
import { refuse } from "../http";
import { accountSubject, DocumentsLeft, privacyFor, purposesOf } from "../privacy";
import { EXTERNAL, PURGE_ROUNDS } from "../retention";
import type { DocumentFileStore } from "../storage/port";
import { holderFrom, type StoresOf } from "./export";

export { type DataExport, exportData, type StoresOf } from "./export";

type Query = <T extends QueryResultRow>(text: string, values?: unknown[]) => Promise<T[]>;

/**
 * Erases an account (Loi 25): refuses while a subscription is active (cancel it in the portal first), deletes the documents, each
 * file from its store first, then `@krizaka/privacy` erases every module in one transaction (the person leaves the audit trail, the rows stay without name,
 * address or detail; the identity and what cascades from it go), withdraws the consents and records the request.
 */
export async function eraseAccount(
  deps: { query: Query; stores: StoresOf; holder?: ObjectHolder },
  accountId: string,
): Promise<void> {
  const { query: q } = deps;
  const [a] = await q<{ plan: string; subscription_status: string | null }>(
    "SELECT plan, subscription_status FROM accounts WHERE id = $1",
    [accountId],
  );
  if (!a) throw refuse(404, "NOT_FOUND", "No such account");
  if (a.plan === "PRO" && (a.subscription_status === "active" || a.subscription_status === "trialing"))
    throw refuse(409, "CANCEL_SUBSCRIPTION_FIRST", "Cancel the subscription first");
  const holder = deps.holder ?? holderFrom(deps.stores);
  for (let round = 0; round < PURGE_ROUNDS; round += 1) {
    await deleteDocumentsOf(q, accountId, holder);
    if (await eraseRows(deps.stores, accountId)) {
      return;
    }
  }
  throw refuse(409, "STORAGE_UNAVAILABLE", "A document is still being read");
}

/** Deletes the account's documents one by one, the file first (also for the administrator's deletion). A store that is not available stops the erasure before any of them goes. */
export async function deleteDocumentsOf(q: Query, accountId: string, holder: ObjectHolder): Promise<void> {
  const held = await q<{
    id: string;
    storage: StorageKind;
    storage_owner: CloudOwner;
    object_key: string | null;
  }>("SELECT id, storage, storage_owner, object_key FROM documents WHERE owner_id = $1 ORDER BY id", [accountId]);
  const stores = new Map<string, DocumentFileStore | undefined>();
  for (const d of held) {
    const store = d.object_key || EXTERNAL.has(d.storage) ? await holder({ ...d, owner_id: accountId }) : undefined;
    if (store === null) {
      throw refuse(409, "STORAGE_UNAVAILABLE", "The storage that holds a document is not available");
    }
    stores.set(d.id, store);
  }
  const storeOf = async (id: string) => stores.get(id);
  for (const id of stores.keys()) {
    await deleteListed(accountId, id, storeOf);
  }
}

/**
 * Every module erases what it holds, then the identity goes, in ONE transaction; the consents are withdrawn and the request recorded
 * (no one named). False when a document arrived meanwhile: nothing went, and its file is to delete first.
 */
async function eraseRows(stores: StoresOf, accountId: string): Promise<boolean> {
  try {
    await privacyFor({ stores, purposes: await purposesOf(accountId) }).eraseSubject(accountSubject(accountId));
    return true;
  } catch (error) {
    if (error instanceof Error && error.cause instanceof DocumentsLeft) {
      return false;
    }
    throw error;
  }
}
