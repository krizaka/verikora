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
import { requestApplicantFile, uploadApplicantDocument } from "./applicant-file";
import { migrate, query } from "./db";
import { storeDocument } from "./documents";
import { cleanPdf } from "./preflight/fixtures";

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
    const erasure = eraseApplication(file.id, landlord.id, file.store, NOW);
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
    const erasure = eraseApplication(file.id, landlord.id, file.store, NOW);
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
    const erasure = eraseApplication(file.id, landlord.id, file.store, NOW);
    await deleting;
    const link = failureOf(attachToApplication(landlord.id, summary.id, file.id, file.store));
    await settled(link);
    file.release();
    await erasure;
    expect(await link).toMatchObject({ body: { code: "CONSENT_REQUIRED" } });
    expect(await documentsOf()).toEqual([]);
    expect([...file.keys]).toEqual([]);
  });
});
