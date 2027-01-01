import { memoryStore } from "@verikora/core";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  attachToApplication,
  CONSENT_MEANS,
  CONSENT_PURPOSE,
  eraseApplication,
  grantConsent,
  NOTICE_VERSION,
} from "./applicant-consent";
import { purgeApplicationFiles, requestApplicantFile, uploadApplicantDocument } from "./applicant-file";
import { migrate, query } from "./db";
import { deleteDocument, storeDocument } from "./documents";
import { cleanPdf } from "./preflight/fixtures";
import { purgeDocument, purgeExpired } from "./retention";
import { disconnectedStore } from "./storage/disconnected";
import { noneStore } from "./storage/none";
import type { DocumentFileStore } from "./storage/port";

/** The store the purge of a decision finds: it looks for it by itself. */
const decided = vi.hoisted(() => ({ store: null as DocumentFileStore | null }));
vi.mock("@/app/active-store", async (original) => ({
  ...(await original<typeof import("@/app/active-store")>()),
  holderOf: async () => decided.store,
}));

/** krizaka-internal#8153 against the real database (DATABASE_IT=1 DATABASE_URL=…): an erased file keeps no document, whatever arrives meanwhile. */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const NOW = new Date("2026-10-24T12:00:00Z");
const TENANT = "verikora-dev";

describe.runIf(enabled)("an erasure and an upload that meet (krizaka-internal#8153)", () => {
  const stamp = Date.now();
  let landlord: { id: string; email: string };
  let n = 0;

  beforeAll(async () => {
    await migrate();
    [landlord] = (await query<{ id: string; email: string }>(
      "INSERT INTO accounts (email) VALUES ($1) RETURNING id, email",
      [`erasure-landlord-${stamp}@verikora.test`],
    )) as [typeof landlord];
  });

  const pdf = async (name: string) => {
    const bytes = await cleanPdf(`${name} ${stamp}`);
    return { name: `${name}.pdf`, type: "application/pdf", size: bytes.length, bytes };
  };
  const waiting = async () =>
    (
      await query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'",
      )
    )[0]!.n;
  const documentsOf = () => query("SELECT id FROM documents WHERE owner_id = $1", [landlord.id]);

  /** A file with one document, in a store whose next write or deletion stops until `open` is called, and the keys it holds. */
  const fileWithADocument = async () => {
    const inner = memoryStore({ kind: "bunny", devOnly: true, owner: "krizaka", residency: "elsewhere" });
    const keys = new Set<string>();
    let stop: "put" | "delete" | null = null;
    let reached = () => {};
    let open = () => {};
    const gate = async (action: "put" | "delete") => {
      if (stop !== action) {
        return;
      }
      stop = null;
      await new Promise<void>((resolve) => {
        open = resolve;
        reached();
      });
    };
    const store: typeof inner = {
      ...inner,
      put: async (key, ...rest) => {
        await gate("put");
        keys.add(key);
        return inner.put(key, ...rest);
      },
      delete: async (key) => {
        await gate("delete");
        keys.delete(key);
        return inner.delete(key);
      },
    };
    const made = await requestApplicantFile(
      landlord,
      { candidateName: "Noa Fictif", candidateEmail: `e${++n}-${stamp}@exemple.test`, types: ["pay-stub"] },
      NOW,
    );
    for (const purpose of [CONSENT_PURPOSE.DOCUMENT_CHECK, CONSENT_PURPOSE.DOCUMENT_KEEP]) {
      await grantConsent(made.id, purpose, { noticeVersion: NOTICE_VERSION, means: CONSENT_MEANS.WEB_FORM }, NOW);
    }
    const upload = async (name: string) =>
      uploadApplicantDocument(
        made.token,
        "pay-stub",
        await pdf(`${name}-${n}`),
        {
          store,
          purgeAfterHours: 24,
          tenant: TENANT,
          keepAllowed: true,
          // No audit is left, so no check starts: only the document matters here.
          auditCaps: () => ({ perMonth: 0, perDay: 0, freeDossiers: 0, overageCents: 0 }),
        },
        NOW,
      );
    await upload("first");
    expect(keys.size).toBe(1);
    /** The next `action` of the store stops: the promise answers once it has, and `release` lets it go on. */
    const stopAt = (action: "put" | "delete") => {
      stop = action;
      return new Promise<void>((resolve) => {
        reached = resolve;
      });
    };
    return { id: made.id, store, keys, upload, stopAt, release: () => open() };
  };
  /** A file whose applicant did not ask to keep documents: they wait in Krizaka's working store, and the manager's keeps nothing. */
  const unkeptFile = async () => {
    const working = memoryStore({ kind: "bunny", devOnly: true, owner: "krizaka", residency: "elsewhere" });
    const keys = new Set<string>();
    const held: typeof working = {
      ...working,
      put: async (key, ...rest) => {
        keys.add(key);
        return working.put(key, ...rest);
      },
      delete: async (key) => {
        keys.delete(key);
        return working.delete(key);
      },
    };
    const made = await requestApplicantFile(
      landlord,
      { candidateName: "Noa Fictif", candidateEmail: `u${++n}-${stamp}@exemple.test`, types: ["pay-stub"] },
      NOW,
    );
    const given = { noticeVersion: NOTICE_VERSION, means: CONSENT_MEANS.WEB_FORM };
    await grantConsent(made.id, CONSENT_PURPOSE.DOCUMENT_CHECK, given, NOW);
    return { id: made.id, held, keys };
  };
  const unkept = (held: Parameters<typeof attachToApplication>[3]) => ({
    keep: false,
    store: noneStore(),
    working: held,
    tenant: TENANT,
    now: NOW,
    purgeAfterHours: 24,
  });
  const settled = async (work: Promise<unknown>) => {
    let done = false;
    void work.finally(() => {
      done = true;
    });
    await vi.waitFor(async () => expect(done || (await waiting()) > 0).toBe(true), { timeout: 10_000 });
  };
  const failureOf = (work: Promise<unknown>) =>
    work.then(
      () => null,
      (error: unknown) => error,
    );

  it("a document uploaded during the erasure does not outlive it", async () => {
    const file = await fileWithADocument();
    const deleting = file.stopAt("delete");
    const erasure = eraseApplication(file.id, landlord.id, async () => file.store, NOW);
    await deleting;
    const upload = failureOf(file.upload("second"));
    await settled(upload);
    file.release();
    await erasure;
    expect(await upload).toMatchObject({ status: 410, body: { code: "APPLICATION_ERASED" } });
    expect(await documentsOf()).toEqual([]);
    expect([...file.keys]).toEqual([]);
  });

  it("a document being stored when the erasure is asked is deleted with the others", async () => {
    const file = await fileWithADocument();
    const storing = file.stopAt("put");
    const upload = failureOf(file.upload("second"));
    await storing;
    const erasure = eraseApplication(file.id, landlord.id, async () => file.store, NOW);
    await settled(erasure);
    file.release();
    await Promise.all([upload, erasure]);
    expect(await documentsOf()).toEqual([]);
    expect([...file.keys]).toEqual([]);
  });

  it("a document the manager links during the erasure does not outlive it either", async () => {
    const file = await fileWithADocument();
    const own = await pdf(`manager-${n}`);
    const { summary } = await storeDocument(landlord.id, own, own.bytes, "other", {
      keep: true,
      store: file.store,
      tenant: TENANT,
      now: NOW,
      purgeAfterHours: 24,
    });
    const deleting = file.stopAt("delete");
    const erasure = eraseApplication(file.id, landlord.id, async () => file.store, NOW);
    await deleting;
    const link = failureOf(attachToApplication(landlord.id, summary.id, file.id, file.store));
    await settled(link);
    file.release();
    await erasure;
    expect(await link).toMatchObject({ body: { code: "CONSENT_REQUIRED" } });
    expect(await documentsOf()).toEqual([]);
    expect([...file.keys]).toEqual([]);
  });

  it("a document that is not kept leaves the store it waits in, or the erasure fails", async () => {
    const file = await unkeptFile();
    const own = await pdf(`unkept-${n}`);
    const { summary, heldBy } = await storeDocument(landlord.id, own, own.bytes, "other", unkept(file.held));
    await attachToApplication(landlord.id, summary.id, file.id, heldBy);
    expect(file.keys.size).toBe(1);
    // The store where the manager keeps documents holds nothing: asking it proves no deletion.
    await expect(eraseApplication(file.id, landlord.id, async () => noneStore(), NOW)).rejects.toMatchObject({
      status: 409,
      body: { code: "STORAGE_UNAVAILABLE" },
    });
    expect(await query("SELECT 1 FROM deletion_receipts WHERE document_id = $1", [summary.id])).toEqual([]);
    await eraseApplication(file.id, landlord.id, async () => heldBy, NOW);
    expect([...file.keys]).toEqual([]);
    expect(await documentsOf()).toEqual([]);
  });

  it("photos read after the erasure do not write their file back", async () => {
    const file = await unkeptFile();
    const own = await pdf(`photos-${n}`);
    const read = async () => ({ text: "words", source: null, file: own.bytes });
    const { summary, heldBy, finish } = await storeDocument(
      landlord.id,
      own,
      own.bytes,
      "other",
      unkept(file.held),
      read as never,
      { defer: true },
    );
    await attachToApplication(landlord.id, summary.id, file.id, heldBy);
    await eraseApplication(file.id, landlord.id, async () => heldBy, NOW);
    await finish!();
    expect([...file.keys]).toEqual([]);
  });

  /** A document that is not kept, whose reading has not ended: `finish` ends it with words and a richer file. */
  const beingRead = async (held: Parameters<typeof unkept>[0], name: string, screeningId: string) => {
    const own = await pdf(`${name}-${n}`);
    const read = async () => ({ text: "words", source: null, file: own.bytes });
    const stored = await storeDocument(landlord.id, own, own.bytes, "other", unkept(held), read as never, {
      defer: true,
    });
    await attachToApplication(landlord.id, stored.summary.id, screeningId, stored.heldBy);
    return { id: stored.summary.id, finish: stored.finish! };
  };
  const textOf = async (id: string) =>
    (
      await query<{ text: string; object_key: string | null }>("SELECT text, object_key FROM documents WHERE id = $1", [
        id,
      ])
    )[0];

  it("a reading that ends after a purge brings back neither the file nor its text", async () => {
    const file = await unkeptFile();
    const document = await beingRead(file.held, "purged", file.id);
    expect(await purgeDocument(query, document.id, "after-check", async () => file.held)).toBe(true);
    await document.finish();
    expect([...file.keys]).toEqual([]);
    expect(await textOf(document.id)).toEqual({ text: "", object_key: null });
  });

  it("a purge that runs while the reading writes its file leaves no file", async () => {
    const file = await fileWithADocument();
    const before = [...file.keys];
    const document = await beingRead(file.store, "meeting", file.id);
    const writing = file.stopAt("put");
    const reading = document.finish();
    await writing;
    expect(await purgeDocument(query, document.id, "after-check", async () => file.store)).toBe(true);
    file.release();
    await reading;
    expect([...file.keys]).toEqual(before);
    expect(await textOf(document.id)).toEqual({ text: "", object_key: null });
  });

  /** The store, when the readings end around one of its deletions: before the `nth` one, or right after it. */
  const endingAt = (held: DocumentFileStore, when: "before" | "after", nth: number, end: () => Promise<void>) => {
    let deletions = 0;
    return {
      ...held,
      delete: async (key: string) => {
        deletions += 1;
        const now = deletions === nth;
        if (now && when === "before") {
          await end();
        }
        await held.delete(key);
        if (now && when === "after") {
          await end();
        }
      },
    };
  };

  it("a reading that ends between the deletion of its file and the end of a purge leaves no file", async () => {
    const file = await unkeptFile();
    const document = await beingRead(file.held, "between", file.id);
    const store = endingAt(file.held, "after", 1, document.finish);
    expect(await purgeDocument(query, document.id, "after-check", async () => store)).toBe(true);
    expect([...file.keys]).toEqual([]);
    expect(await textOf(document.id)).toEqual({ text: "", object_key: null });
    expect(await query("SELECT 1 FROM deletion_receipts WHERE document_id = $1", [document.id])).toHaveLength(1);
  });

  it("readings that end while the sweep deletes the next document leave no file", async () => {
    const file = await unkeptFile();
    const first = await beingRead(file.held, "sweep-a", file.id);
    const second = await beingRead(file.held, "sweep-b", file.id);
    const store = endingAt(file.held, "before", 2, async () => {
      await first.finish();
      await second.finish();
    });
    await purgeExpired(query, new Date("2026-10-26T12:00:00Z"), async () => store);
    expect([...file.keys]).toEqual([]);
    for (const { id } of [first, second]) {
      expect(await textOf(id)).toEqual({ text: "", object_key: null });
    }
  });

  it("readings that end while a decision purges the next document leave no file", async () => {
    const file = await unkeptFile();
    const first = await beingRead(file.held, "decision-a", file.id);
    const second = await beingRead(file.held, "decision-b", file.id);
    decided.store = endingAt(file.held, "before", 2, async () => {
      await first.finish();
      await second.finish();
    });
    expect(await purgeApplicationFiles(landlord.id, file.id, undefined, NOW)).toBe(2);
    expect([...file.keys]).toEqual([]);
  });

  it("a reading that ends while the manager deletes the document leaves no file", async () => {
    const file = await unkeptFile();
    const document = await beingRead(file.held, "manager-deletes", file.id);
    const store = endingAt(file.held, "after", 1, document.finish);
    await deleteDocument(landlord.id, document.id, async () => store);
    expect([...file.keys]).toEqual([]);
    expect(await textOf(document.id)).toBeUndefined();
  });

  it("a file left in the cloud its owner disconnected is never said deleted", async () => {
    const file = await fileWithADocument();
    const [document] = await query<{ id: string }>("SELECT id FROM documents WHERE screening_id = $1", [file.id]);
    await eraseApplication(file.id, landlord.id, async () => disconnectedStore("dropbox"), NOW);
    expect(await query("SELECT 1 FROM documents WHERE screening_id = $1", [file.id])).toEqual([]);
    const [receipt] = await query<{ body: string }>("SELECT body FROM deletion_receipts WHERE document_id = $1", [
      document!.id,
    ]);
    const { objects } = (JSON.parse(receipt!.body) as { payload: { objects: { kind: string; result: string }[] } })
      .payload;
    expect(objects.find((o) => o.kind === "file")).toMatchObject({ result: "left-in-owner-cloud" });
  });
});
