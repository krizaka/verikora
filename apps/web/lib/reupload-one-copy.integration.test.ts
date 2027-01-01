import { beforeAll, describe, expect, it } from "vitest";

import { migrate, query } from "./db";
import { type StoragePolicy, storeDocument } from "./documents";
import { memoryStore } from "./storage/memory";
import type { DocumentFileStore } from "./storage/port";

/** A file whose reading failed is dropped again (krizaka-internal#8773): one copy of it stays, in the store chosen now. Real PostgreSQL. */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const FILE = { name: "bail.txt", type: "text/plain", size: 100 };

describe.runIf(enabled)("a file dropped again after a failed reading", () => {
  beforeAll(async () => {
    await migrate();
  });
  const mine = () => memoryStore({ kind: "bunny", devOnly: true, owner: "workspace", residency: "elsewhere" });
  const krizaka = () => memoryStore({ kind: "none", devOnly: true, owner: "krizaka", residency: "elsewhere" });

  /** A first drop kept nowhere but in Krizaka's working store, whose reading then failed. */
  async function failedDrop() {
    const [account] = await query<{ id: string }>(
      "INSERT INTO accounts (email, password_hash, email_verified_at) VALUES ($1, 'x', now()) RETURNING id",
      [`again-${Math.random().toString(36).slice(2)}@verikora.test`],
    );
    const owner = account!.id;
    const bytes = new TextEncoder().encode(`BAIL DE LOGEMENT\nLoyer mensuel : 1 450 $.\n${owner}`);
    const [working, cloud] = [krizaka(), mine()];
    /** The store the row names, as the application finds it. */
    const holder = async (id: string): Promise<DocumentFileStore> => {
      const [row] = await query<{ storage: string }>("SELECT storage FROM documents WHERE id = $1", [id]);
      return row!.storage === "bunny" ? cloud : working;
    };
    const drop = (keep: boolean, storeOf: StoragePolicy["storeOf"] = holder) =>
      storeDocument(owner, FILE, bytes, "lease", {
        keep,
        store: cloud,
        working,
        storeOf,
        now: new Date("2027-01-01T12:00:00Z"),
        purgeAfterHours: 24,
        tenant: "verikora-dev",
      });
    const { summary } = await drop(false);
    await query("UPDATE documents SET extraction = 'failed' WHERE id = $1", [summary.id]);
    const keyOf = async () =>
      (await query<{ object_key: string }>("SELECT object_key FROM documents WHERE id = $1", [summary.id]))[0]!
        .object_key;
    return { id: summary.id, working, cloud, drop, keyOf, key: await keyOf() };
  }

  it("a second drop in another store leaves one copy", async () => {
    const { id, working, cloud, drop, keyOf, key } = await failedDrop();
    expect((await drop(true)).summary.id, "the same document").toBe(id);
    expect(await working.get(key), "the former copy is gone").toBeNull();
    expect(await cloud.get(await keyOf())).not.toBeNull();
  });

  it("a store that does not answer refuses the second drop and loses nothing", async () => {
    const { id, working, cloud, drop, keyOf, key } = await failedDrop();
    const silent: DocumentFileStore = {
      ...working,
      delete: async () => {
        throw new Error("down");
      },
    };
    await expect(drop(true, async () => silent)).rejects.toMatchObject({
      status: 409,
      body: { code: "STORAGE_UNAVAILABLE" },
    });
    await expect(
      drop(true, async () => undefined),
      "nobody knows its store",
    ).rejects.toMatchObject({ status: 409, body: { code: "STORAGE_UNAVAILABLE" } });
    expect(await keyOf()).toBe(key);
    expect(await working.get(key)).not.toBeNull();
    expect(await cloud.get(key)).toBeNull();
    expect(await query("SELECT storage, extraction FROM documents WHERE id = $1", [id])).toEqual([
      { storage: "none", extraction: "failed" },
    ]);
  });

  it("the same choice puts the file back in the same store", async () => {
    const { working, drop, keyOf } = await failedDrop();
    await drop(false);
    expect(await working.get(await keyOf())).not.toBeNull();
  });
});
