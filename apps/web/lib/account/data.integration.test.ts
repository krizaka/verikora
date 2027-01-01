import { beforeAll, describe, expect, it } from "vitest";

import { deleteAccount } from "../admin";
import { seedAudits } from "../audit-credits.testkit";
import { migrate, query } from "../db";
import { type StoragePolicy, storeDocument } from "../documents";
import { grantConsent, grantedConsents, revokeConsent } from "../flows";
import { attachToLease } from "../lease-bundle";
import { accountSubject, privacyFor, purposesOf } from "../privacy";
import { memoryStore } from "../storage/memory";
import { noneStore } from "../storage/none";
import { eraseAccount, exportData } from "./data";

/** Export and erasure against a real PostgreSQL (skipped without DATABASE_IT=1 and DATABASE_URL). */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const NOW = new Date("2026-10-22T12:00:00Z");

describe.runIf(enabled)("export and erasure (Loi 25)", () => {
  beforeAll(async () => {
    await migrate();
  });
  const account = async (extra = "") =>
    (
      await query<{ id: string }>(
        `INSERT INTO accounts (email, password_hash, email_verified_at, name ${extra ? ", " + extra.split("=")[0] : ""}) VALUES ($1, 'x', now(), 'Éric' ${extra ? ", " + extra.split("=")[1] : ""}) RETURNING id`,
        [`d-${Math.random().toString(36).slice(2)}@verikora.test`],
      )
    )[0]!.id;
  const dev = () => memoryStore({ kind: "bunny", devOnly: true, owner: "krizaka", residency: "elsewhere" });
  const policy = (keep: boolean, store: ReturnType<typeof dev> | ReturnType<typeof noneStore>): StoragePolicy => ({
    keep,
    store,
    now: NOW,
    purgeAfterHours: 24,
    tenant: "verikora-dev",
  });
  const file = { name: "bail.txt", type: "text/plain", size: 90 };
  const bytes = (n: string) => new TextEncoder().encode(`BAIL DE LOGEMENT\nLoyer mensuel : 1 450 $ ${n}\n`);

  it("exports the profile, the organisation, the documents with their kept files and their reports — never the password", async () => {
    const owner = await account();
    const store = dev();
    const kept = await storeDocument(owner, file, bytes("k"), "lease", policy(true, store));
    const gone = await storeDocument(owner, file, bytes("g"), "lease", policy(false, store));
    await query(
      "INSERT INTO analyses (document_id, studio, status, run_id, report) VALUES ($1, 'compliance-check', 'succeeded', gen_random_uuid(), '{\"findings\":[]}')",
      [gone.summary.id],
    );
    await query("UPDATE documents SET content = ''::bytea, text = '', object_key = NULL WHERE id = $1", [
      gone.summary.id,
    ]);
    const [lib] = await query<{ id: string }>(
      "INSERT INTO libraries (owner_id, name) VALUES ($1, 'Ma bibliothèque') RETURNING id",
      [owner],
    );
    await query("INSERT INTO collections (library_id, name) VALUES ($1, 'Baux')", [lib!.id]);
    const out = await exportData(query, owner, () => store, NOW);
    expect(out.exportedAt).toBe(NOW.toISOString());
    expect(JSON.stringify(out)).not.toContain("password");
    expect(out.profile).toMatchObject({ name: "Éric" });
    // every account has a default collection (krizaka/verikora#205): the export says which one it is
    expect(out.libraries.flatMap((l) => l.collections).filter((c) => c.isDefault)).toHaveLength(1);
    expect(out.libraries.find((l) => l.name === "Ma bibliothèque")).toMatchObject({
      collections: [{ name: "Baux", isDefault: false }],
    });
    const k = out.documents.find((d) => d.id === kept.summary.id)!;
    expect(Buffer.from(k.file!.base64, "base64").toString()).toContain("1 450");
    expect(k.storage).toBe("bunny");
    const g = out.documents.find((d) => d.id === gone.summary.id)!;
    expect(g.file).toBeNull();
    expect(g.text).toBeNull();
    expect(g.analyses).toHaveLength(1);
  });

  it("erases the account: kept files leave their store, the audit trail loses the person, the identity and its data go", async () => {
    const owner = await account();
    const store = dev();
    const doc = await storeDocument(owner, file, bytes("e"), "lease", policy(true, store));
    await query(
      "INSERT INTO audit_log (actor_id, actor_label, action, target_id, detail, ip) VALUES ($1, 'eric@example.test', 'document.uploaded', $2, '{\"size\":1}', '203.0.113.9')",
      [owner, doc.summary.id],
    );
    expect(store.size()).toBe(1);
    await eraseAccount({ query, stores: () => store }, owner);
    expect(store.size()).toBe(0);
    expect(await query("SELECT 1 FROM accounts WHERE id = $1", [owner])).toHaveLength(0);
    expect(await query("SELECT 1 FROM documents WHERE owner_id = $1", [owner])).toHaveLength(0);
    // The package's table clears the actor with the account (ON DELETE SET NULL): the entry is found by its target, no longer by the person.
    const [trail] = await query<{ actor_label: string; ip: string | null; detail: unknown; actor_id: string | null }>(
      "SELECT actor_label, ip, detail, actor_id FROM audit_log WHERE target_id = $1",
      [doc.summary.id],
    );
    expect(trail).toEqual({ actor_label: "deleted account", ip: null, detail: {}, actor_id: null });
  });

  it("an account that holds a credits ledger is erased like any other: the ledger keeps its lines under a bare id, nothing points at the person (verikora#261)", async () => {
    const owner = await account();
    const store = dev();
    await storeDocument(owner, file, bytes("g"), "lease", policy(true, store));
    await seedAudits(owner, { credits: 4, freeUsed: true });
    await eraseAccount({ query, stores: () => store }, owner);
    expect(store.size()).toBe(0);
    expect(await query("SELECT 1 FROM accounts WHERE id = $1", [owner])).toHaveLength(0);
    // the ledger is an accounting record: the lines are all there and the balance is as it was, but the id leads to no one
    const [ledger] = await query<{ n: number; total: number }>(
      "SELECT count(*)::int AS n, COALESCE(sum(amount), 0)::int AS total FROM credits.entry WHERE account_id = $1",
      [owner],
    );
    expect(ledger!.total).toBe(4);
    expect(ledger!.n).toBe(3); // the free grant, its spend, the purchase
    expect(
      (await query<{ n: number }>('SELECT count(*)::int AS n FROM credits."grant" WHERE account_id = $1', [owner]))[0]!
        .n,
    ).toBe(2);
  });

  it("the export lists every module's data: the person's part, screenings, credits, coupons, consents and the trail (verikora#264, #262)", async () => {
    const owner = await account();
    const label = `${owner}@verikora.test`;
    const store = dev();
    await storeDocument(owner, file, bytes("x"), "lease", policy(true, store));
    await seedAudits(owner, { credits: 2 });
    await query(
      "INSERT INTO screenings (landlord_id, tenant_name, tenant_email, provider, token_hash, expires_at) VALUES ($1, 'Ana', 'ana@example.test', 'test', $2, now() + interval '1 day')",
      [owner, `t-${owner}`],
    );
    await grantConsent({ id: owner, email: label }, "screening-landlord-undertaking", undefined, "flow@1");
    await query(
      `INSERT INTO audit.entry (at, actor_id, actor_label, action) VALUES (now(), $1, '${label}', 'document.uploaded')`,
      [owner],
    );
    const out = await privacyFor({ stores: () => store, purposes: await purposesOf(owner), now: NOW }).exportSubject(
      query,
      accountSubject(owner),
    );
    expect(Object.keys(out.modules).sort()).toEqual([
      "audit",
      "consents",
      "coupons",
      "credits",
      "identity",
      "screenings",
      "verikora",
    ]);
    const mine = out.modules.verikora as { documents: unknown[]; profile: { id: string } };
    expect(mine.profile.id).toBe(owner);
    expect(mine.documents).toHaveLength(1);
    expect(out.modules.screenings as unknown[]).toHaveLength(1);
    expect(JSON.stringify(out.modules.screenings)).not.toContain(`t-${owner}`); // never the link's hash
    expect((out.modules.credits as { amount: number }[]).reduce((n, l) => n + l.amount, 0)).toBe(2);
    expect(out.modules.consents as unknown[]).toHaveLength(1);
    expect(out.modules.audit as unknown[]).toHaveLength(2); // the consent given and the upload
    expect(JSON.stringify(out)).not.toContain("password");
  });

  it("consents are granted, read and withdrawn through the privacy module, each change a line (verikora#264)", async () => {
    const owner = await account();
    const label = `${owner}@verikora.test`;
    const who = { id: owner, email: label };
    await grantConsent(who, "screening-landlord-undertaking", undefined, "flow@2");
    await grantConsent(who, "screening-landlord-undertaking", undefined, "flow@2"); // already given: no second line
    expect(await grantedConsents(owner)).toEqual(["screening-landlord-undertaking"]);
    await revokeConsent(who, "screening-landlord-undertaking");
    expect(await grantedConsents(owner)).toEqual([]);
    await grantConsent(who, "screening-landlord-undertaking", undefined, "flow@3");
    const lines = await query<{ granted: boolean; version: string }>(
      "SELECT granted, version FROM privacy.consent WHERE subject_id = $1 ORDER BY seq",
      [owner],
    );
    expect(lines.map((l) => [l.granted, l.version])).toEqual([
      [true, "flow@2"],
      [false, "withdrawal"],
      [true, "flow@3"],
    ]);
  });

  it("an erasure withdraws the live consents, records the request without naming the person, and leaves the trail without them (verikora#264)", async () => {
    const owner = await account();
    const label = `${owner}@verikora.test`;
    const store = dev();
    await grantConsent({ id: owner, email: label }, "screening-landlord-undertaking", undefined, "flow@1");
    await query(
      `INSERT INTO audit.entry (at, actor_id, actor_label, action, ip) VALUES (now(), $1, '${label}', 'document.uploaded', '203.0.113.9')`,
      [owner],
    );
    await eraseAccount({ query, stores: () => store }, owner);
    expect(await query("SELECT 1 FROM accounts WHERE id = $1", [owner])).toHaveLength(0);
    const consents = await query<{ granted: boolean; means: string }>(
      "SELECT granted, means FROM privacy.consent WHERE subject_id = $1 ORDER BY seq",
      [owner],
    );
    expect(consents.map((c) => c.granted)).toEqual([true, false]);
    expect(consents[1]!.means).toBe("erasure");
    const [request] = await query<{ kind: string; status: string; subject_id: string; failure: string | null }>(
      "SELECT kind, status, subject_id, failure FROM privacy.request WHERE subject_id = $1",
      [owner],
    );
    expect(request).toEqual({ kind: "erasure", status: "completed", subject_id: owner, failure: null });
    const trail = await query<{ actor_id: string | null; actor_label: string; ip: string | null }>(
      "SELECT actor_id, actor_label, host(ip) AS ip FROM audit.entry WHERE action = 'document.uploaded' AND actor_label <> '${label}' AND detail = '{}'::jsonb ORDER BY id DESC LIMIT 1",
    );
    expect(trail[0]).toMatchObject({ actor_id: null, ip: null });
    expect(JSON.stringify(await query("SELECT * FROM audit.entry WHERE actor_label = '${label}'"))).toBe("[]");
  });

  /** A photo not read yet: `finish` ends its reading, which puts a richer file in place of the stored one. */
  const beingRead = async (owner: string, store: ReturnType<typeof dev>, name: string) => {
    const photo = bytes(name);
    const read = async () => ({ text: "words", source: null, file: bytes(`${name}, read`) });
    const stored = await storeDocument(owner, file, photo, "lease", policy(true, store), read as never, {
      defer: true,
    });
    return stored.finish!;
  };
  /** The store, where something happens once, right after its first deletion. */
  const afterFirstDeletion = (store: ReturnType<typeof dev>, happens: () => Promise<unknown>) => {
    let pending = true;
    return {
      ...store,
      delete: async (key: string) => {
        await store.delete(key);
        if (pending) {
          pending = false;
          await happens();
        }
      },
    };
  };
  const nothingLeft = async (owner: string, store: ReturnType<typeof dev>) => {
    expect(store.size(), "no file is left in the store").toBe(0);
    expect(await query("SELECT 1 FROM documents WHERE owner_id = $1", [owner])).toHaveLength(0);
    expect(await query("SELECT 1 FROM accounts WHERE id = $1", [owner])).toHaveLength(0);
  };

  it("a reading that ends during the erasure leaves no row and no file", async () => {
    const owner = await account();
    const store = dev();
    const finish = await beingRead(owner, store, "reading");
    const racing = afterFirstDeletion(store, finish);
    await eraseAccount({ query, stores: () => racing, holder: async () => racing }, owner);
    await nothingLeft(owner, store);
  });

  it("a document that arrives during the erasure leaves no row and no file", async () => {
    const owner = await account();
    const store = dev();
    await storeDocument(owner, file, bytes("first"), "lease", policy(true, store));
    const racing = afterFirstDeletion(store, () =>
      storeDocument(owner, file, bytes("arrives"), "lease", policy(true, store)),
    );
    await eraseAccount({ query, stores: () => racing, holder: async () => racing }, owner);
    await nothingLeft(owner, store);
  });

  it("a lease and its annexes go with the account, files included", async () => {
    const owner = await account();
    const store = dev();
    const ids: string[] = [];
    for (const name of ["lease", "annex"]) {
      ids.push((await storeDocument(owner, file, bytes(name), "lease", policy(true, store))).summary.id);
    }
    ids.sort((a, b) => (a < b ? -1 : 1));
    await attachToLease(owner, ids[0]!, ids[1]!, "annex");
    await eraseAccount({ query, stores: () => store, holder: async () => store }, owner);
    await nothingLeft(owner, store);
  });

  /** An upload whose bytes wait: `land` lets them reach the store, and answers what the person was told. */
  const uploading = async (owner: string, store: ReturnType<typeof dev>) => {
    let arrived = () => {};
    const reached = new Promise<void>((resolve) => (arrived = resolve));
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const put: typeof store.put = async (...args) => {
      arrived();
      await gate;
      return store.put(...args);
    };
    const upload = storeDocument(owner, file, bytes("slow"), "lease", policy(true, { ...store, put })).then(
      () => null,
      (error: unknown) => error,
    );
    await reached;
    return () => {
      open();
      return upload;
    };
  };

  it("an upload whose bytes land after the erasure leaves no file, and is refused", async () => {
    const owner = await account();
    const store = dev();
    const land = await uploading(owner, store);
    await eraseAccount({ query, stores: () => store, holder: async () => store }, owner);
    expect(await land()).toMatchObject({ status: 404 });
    await nothingLeft(owner, store);
  });

  it("an upload whose bytes land during the erasure leaves no row and no file", async () => {
    const owner = await account();
    const store = dev();
    const land = await uploading(owner, store);
    const racing = afterFirstDeletion(store, land);
    await eraseAccount({ query, stores: () => racing, holder: async () => racing }, owner);
    await nothingLeft(owner, store);
  });

  it("an upload to the person's own cloud that lands during the erasure leaves no file there", async () => {
    const owner = await account();
    const [krizaka, mine] = [dev(), dev()];
    const own = { ...mine, describe: () => ({ ...mine.describe(), owner: "workspace" as const }) };
    const land = await uploading(owner, own);
    const landing = { once: land as (() => Promise<unknown>) | null };
    const racing = (store: typeof own) => ({
      ...store,
      delete: async (key: string) => {
        await store.delete(key);
        const now = landing.once;
        landing.once = null;
        await now?.();
      },
    });
    const holder = async (d: { storage_owner: string }) =>
      racing(d.storage_owner === "workspace" ? own : (krizaka as never));
    await eraseAccount({ query, stores: () => racing(krizaka as never), holder }, owner);
    await nothingLeft(owner, mine);
    expect(krizaka.size()).toBe(0);
  });

  it("an account deleted by an administrator leaves no file in the store", async () => {
    const owner = await account();
    const admin = await account("role='ADMIN'");
    const store = dev();
    await storeDocument(owner, file, bytes("by an administrator"), "lease", policy(true, store));
    const [{ email }] = (await query<{ email: string }>("SELECT email FROM accounts WHERE id = $1", [owner])) as [
      { email: string },
    ];
    await deleteAccount({ id: admin, email: "admin@verikora.test" }, owner, email, undefined, async () => store);
    await nothingLeft(owner, store);
  });

  it("refuses while a subscription is active: cancel it in the portal first", async () => {
    const owner = await account("plan='PRO'");
    await query("UPDATE accounts SET subscription_status = 'active' WHERE id = $1", [owner]);
    await expect(eraseAccount({ query, stores: () => noneStore() }, owner)).rejects.toMatchObject({
      status: 409,
      body: { code: "CANCEL_SUBSCRIPTION_FIRST" },
    });
    expect(await query("SELECT 1 FROM accounts WHERE id = $1", [owner])).toHaveLength(1);
  });
});
