import { isDisconnected } from "./storage/disconnected";
import type { DocumentFileStore } from "./storage/port";

/** A row that may have a file in a store: who owns it, where it lives, under which key (ADR-0012). */
export interface HeldObject {
  owner_id: string;
  storage: string;
  storage_owner: string;
  object_key: string | null;
}

/** Finds the store that holds a document's file (Krizaka's working store, or the owner's own cloud); null when it is not available. */
export type ObjectHolder = (row: HeldObject) => Promise<DocumentFileStore | null>;

/** The holder of callers that give none: no store is available, so a stored file is never purged half way. */
export const noHolder: ObjectHolder = async () => null;

/**
 * What became of a file the row no longer holds: `gone` from its store, or `left` in the cloud its owner disconnected, which we cannot
 * reach. The receipt says which one (krizaka-internal#8153).
 */
export const REMOVAL = { gone: "gone", left: "left" } as const;
export type Removal = (typeof REMOVAL)[keyof typeof REMOVAL];

/** Deletes a key from its store and says what became of the file. Throws when the store does not answer. */
export async function removeFrom(store: DocumentFileStore, key: string): Promise<Removal> {
  await store.delete(key);
  return isDisconnected(store) ? REMOVAL.left : REMOVAL.gone;
}

/**
 * Deletes the file of a row from its store and says what became of it (`gone` too when the row names no file); null when the store is
 * not available or did not answer — the caller then keeps the row, and the sweep retries.
 */
export async function removeObject(row: HeldObject, holder: ObjectHolder): Promise<Removal | null> {
  if (!row.object_key) return REMOVAL.gone;
  try {
    const store = await holder(row);
    if (!store) return null;
    return await removeFrom(store, row.object_key);
  } catch {
    return null;
  }
}
