import { beforeAll, describe, expect, it } from "vitest";

import { migrate, query } from "../db";
import { deleteListed, type StoragePolicy, storeDocument } from "../documents";
import { attachToLease } from "../lease-bundle";
import { memoryStore } from "../storage/memory";
import type { DocumentFileStore } from "../storage/port";
import * as org from "./store";

/** What becomes of the stored files when their collection or folder goes (krizaka-internal#8772), against a real PostgreSQL. */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const NOW = new Date("2027-01-01T12:00:00Z");

describe.runIf(enabled)("the files of a deleted collection or folder", () => {
  beforeAll(async () => {
    await migrate();
  });
  /** A collection with a document of its own and one in its folder, both kept in the store. */
  const library = async () => {
    const [account] = await query<{ id: string }>(
      "INSERT INTO accounts (email, password_hash, email_verified_at) VALUES ($1, 'x', now()) RETURNING id",
      [`c-${Math.random().toString(36).slice(2)}@verikora.test`],
    );
    const owner = account!.id;
    const store = memoryStore({ kind: "bunny", devOnly: true, owner: "krizaka", residency: "elsewhere" });
    const policy: StoragePolicy = { keep: true, store, now: NOW, purgeAfterHours: 24, tenant: "verikora-dev" };
    const { id: libraryId } = await org.ensureLibrary(query, owner, "L");
    const collection = await org.createCollection(query, owner, libraryId, "C");
    const folder = await org.createFolder(query, owner, collection.id, "F");
    for (const folderId of [null, folder.id]) {
      const bytes = new TextEncoder().encode(`BAIL DE LOGEMENT ${folderId}`);
      const file = { name: "bail.txt", type: "text/plain", size: bytes.length };
      const { summary } = await storeDocument(owner, file, bytes, "lease", policy);
      await org.placeDocument(query, owner, summary.id, { collectionId: collection.id, folderId });
    }
    const documents = () => query("SELECT 1 FROM documents WHERE owner_id = $1", [owner]);
    return { owner, store, collection, folder, documents };
  };
  const removeFrom = (store: DocumentFileStore) => (owner: string, id: string) =>
    deleteListed(owner, id, async () => store);

  it("a collection deleted with its files leaves none in the store", async () => {
    const { owner, store, collection, documents } = await library();
    expect(store.size()).toBe(2);
    await org.deleteCollection(query, owner, collection.id, { files: "delete" }, removeFrom(store));
    expect(store.size()).toBe(0);
    expect(await documents()).toHaveLength(0);
  });

  it("a folder deleted with its files leaves none in the store and touches no other", async () => {
    const { owner, store, folder, documents } = await library();
    await org.deleteFolder(query, owner, folder.id, { files: "delete" }, removeFrom(store));
    expect(store.size()).toBe(1);
    expect(await documents()).toHaveLength(1);
  });

  it("a lease deleted with its collection takes its annexes' files with it, in the collection or outside it", async () => {
    const { owner, store, collection, documents } = await library();
    const ids = (await query<{ id: string }>("SELECT id FROM documents WHERE owner_id = $1 ORDER BY id", [owner])).map(
      (row) => row.id,
    );
    // The lease comes first in the list: its row takes the annex's with it before the annex's turn.
    await attachToLease(owner, ids[0]!, ids[1]!, "annex");
    await org.deleteCollection(query, owner, collection.id, { files: "delete" }, removeFrom(store));
    expect(store.size()).toBe(0);
    expect(await documents()).toHaveLength(0);

    const outside = await library();
    const [lease, annex] = await query<{ id: string }>(
      "SELECT id FROM documents WHERE owner_id = $1 ORDER BY (folder_id IS NULL)",
      [outside.owner],
    );
    await attachToLease(outside.owner, lease!.id, annex!.id, "annex");
    await org.deleteFolder(query, outside.owner, outside.folder.id, { files: "delete" }, removeFrom(outside.store));
    expect(outside.store.size()).toBe(0);
    expect(await outside.documents()).toHaveLength(0);
  });

  it("a store that does not answer refuses the deletion: the collection and its documents stay", async () => {
    const { owner, store, collection, documents } = await library();
    const down = { ...store, delete: () => Promise.reject(new Error("the store does not answer")) };
    await expect(
      org.deleteCollection(query, owner, collection.id, { files: "delete" }, removeFrom(down)),
    ).rejects.toMatchObject({ status: 409, body: { code: "STORAGE_UNAVAILABLE" } });
    expect(await documents()).toHaveLength(2);
    await expect(org.ownedCollection(query, owner, collection.id)).resolves.toMatchObject({ id: collection.id });
  });
});
