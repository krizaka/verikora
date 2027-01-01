import { randomUUID } from "node:crypto";

import { ANALYSIS_STATUS, type RunPayload } from "@verikora/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { workingStore } from "../app/active-store";
import { eraseAccount } from "./account/data";
import { getAnalysis } from "./analyses";
import { seedAudits } from "./audit-credits.testkit";
import { entitlementOf } from "./billing";
import { startCheck } from "./checks";
import { migrate, query } from "./db";
import { deleteDocument, documentStorage, getDocument, getFile, type StoragePolicy, storeDocument } from "./documents";
import { LEASE_REPORT, leaseLines } from "./fixtures/lease-report";
import { seedDatabase } from "./flows";
import { renameDocument } from "./organisation/store";
import { accessTo, createGrant, loadTarget } from "./report-access";
import { purgeExpired, purgeIfDone } from "./retention";
import { useSovkoraClient } from "./sovkora";
import { localStore } from "./storage/local";
import { memoryStore } from "./storage/memory";
import { noneStore } from "./storage/none";

/** Keep or purge against a real PostgreSQL (skipped without DATABASE_IT=1 and DATABASE_URL). */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const NOW = new Date("2026-10-22T12:00:00Z");
const LEASE = "BAIL DE LOGEMENT\nLoyer mensuel : 1 450 $, payable le premier jour du mois.\n";

describe.runIf(enabled)("keep or purge (ADR-0007)", () => {
  beforeAll(async () => {
    await migrate();
  });
  const account = async () =>
    (
      await query<{ id: string }>(
        "INSERT INTO accounts (email, password_hash, email_verified_at) VALUES ($1, 'x', now()) RETURNING id",
        [`r-${Math.random().toString(36).slice(2)}@verikora.test`],
      )
    )[0]!.id;
  /** Where the bytes of a document that is not kept wait for their purge (ADR-0012). */
  const work = async () => localStore();
  const bytes = (n: string) => new TextEncoder().encode(`${LEASE}${n}`);
  const file = { name: "bail.txt", type: "text/plain", size: 100 };
  const dev = () => memoryStore({ kind: "bunny", devOnly: true, owner: "krizaka", residency: "elsewhere" });
  const policy = (
    keep: boolean,
    store: ReturnType<typeof dev> | ReturnType<typeof noneStore> = noneStore(),
  ): StoragePolicy => ({ keep, store, now: NOW, purgeAfterHours: 24, tenant: "verikora-dev" });
  const finish = async (documentId: string) => {
    const [a] = await query<{ id: string }>(
      "INSERT INTO analyses (document_id, studio, status, run_id, report, finished_at) VALUES ($1, 'compliance-check', 'succeeded', gen_random_uuid(), '{\"findings\":[]}', now()) RETURNING id",
      [documentId],
    );
    return a!.id;
  };

  it("a purge is verifiable: the content and text are empty and an audit row « document.purged » exists", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, bytes("audit"), "lease", policy(false));
    await finish(summary.id);
    expect(await purgeIfDone(query, summary.id, work)).toBe(true);
    const [row] = await query<{ n: number; t: string }>(
      "SELECT octet_length(content) AS n, text AS t FROM documents WHERE id = $1",
      [summary.id],
    );
    expect(row).toEqual({ n: 0, t: "" });
    expect(
      await query("SELECT 1 FROM audit_log WHERE action = 'document.purged' AND target_id = $1", [summary.id]),
    ).toHaveLength(1);
  });

  it("a keep is recorded with its date", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, bytes("kept"), "lease", policy(true));
    const [row] = await query<{ keep_consent_at: Date | null }>("SELECT keep_consent_at FROM documents WHERE id = $1", [
      summary.id,
    ]);
    expect(row!.keep_consent_at?.toISOString()).toBe(NOW.toISOString());
  });

  it("the policy is a row: an owner's rule changes the window of the screening result, no deploy", async () => {
    const owner = await account();
    const { policyFor, resultDays, SUBJECT } = await import("./retention-policy");
    expect(resultDays(await policyFor(owner, SUBJECT.screeningResult))).toBe(30);
    await query(
      "INSERT INTO retention_policies (id, purge_on, days) VALUES ('seven-days', 'days', 7) ON CONFLICT DO NOTHING",
    );
    await query(
      "INSERT INTO retention_rule (owner_id, subject, policy_id) VALUES ($1, 'screening-result', 'seven-days')",
      [owner],
    );
    expect(resultDays(await policyFor(owner, SUBJECT.screeningResult))).toBe(7);
  });

  it("a document is NOT kept by default: after its check the file and the text are purged and the report stays", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, bytes("a"), "lease", policy(false));
    const before = await documentStorage(owner, summary.id, () => noneStore().describe());
    expect(before).toMatchObject({ storage: { kind: "none" }, purged: false });
    expect(before.retainUntil).toBe("2026-10-23T12:00:00.000Z");
    await finish(summary.id);
    expect(await purgeIfDone(query, summary.id, work)).toBe(true);
    const after = await documentStorage(owner, summary.id, () => noneStore().describe());
    expect(after).toMatchObject({ storage: { kind: "none" }, purged: true, retainUntil: null });
    const detail = await getDocument(owner, summary.id);
    expect(detail.text).toBe("");
    expect(detail.insight).toBeUndefined();
    expect(detail.analyses).toHaveLength(1);
    expect(detail.sha256).toHaveLength(64);
    await expect(getFile(owner, summary.id, localStore())).rejects.toMatchObject({
      status: 409,
      body: { code: "NOT_KEPT" },
    });
  });

  it("does not purge while another check of the document is still running", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, bytes("b"), "lease", policy(false));
    await query(
      "INSERT INTO analyses (document_id, studio, status, run_id) VALUES ($1, 'document-authenticity', 'running', gen_random_uuid())",
      [summary.id],
    );
    expect(await purgeIfDone(query, summary.id, work)).toBe(false);
    expect((await documentStorage(owner, summary.id, () => noneStore().describe())).purged).toBe(false);
  });

  it("a kept document goes to the configured store (Bunny in development), leaves nothing in the database, and says so", async () => {
    const owner = await account();
    const store = dev();
    const { summary } = await storeDocument(owner, file, bytes("c"), "lease", policy(true, store));
    const info = await documentStorage(owner, summary.id, () => store.describe());
    expect(info.storage).toMatchObject({ kind: "bunny", devOnly: true });
    expect(info.purged).toBe(false);
    const [row] = await query<{ n: number }>("SELECT octet_length(content) AS n FROM documents WHERE id = $1", [
      summary.id,
    ]);
    expect(row!.n).toBe(0);
    expect(store.size()).toBe(1);
    expect((await getFile(owner, summary.id, store)).content.toString()).toContain("1 450");
    expect((await getDocument(owner, summary.id)).text).toContain("Loyer mensuel");
    await finish(summary.id);
    expect(await purgeIfDone(query, summary.id, work)).toBe(false);
    await deleteDocument(owner, summary.id, async () => store);
    expect(store.size()).toBe(0);
  });

  it("a kept document with no external store stays in Krizaka's database", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, bytes("d"), "lease", policy(true));
    expect((await documentStorage(owner, summary.id, () => noneStore().describe())).storage).toMatchObject({
      kind: "database",
      residency: "canada",
    });
    expect((await getFile(owner, summary.id, localStore())).content.toString()).toContain("Loyer");
  });

  it("when the store does not answer, the upload fails cleanly and nothing is left", async () => {
    const owner = await account();
    const broken = {
      ...dev(),
      put: async () => {
        throw new Error("down");
      },
    };
    await expect(storeDocument(owner, file, bytes("e"), "lease", policy(true, broken))).rejects.toMatchObject({
      status: 502,
      body: { code: "STORAGE_UNAVAILABLE" },
    });
    expect(await query("SELECT 1 FROM documents WHERE owner_id = $1", [owner])).toHaveLength(0);
  });

  it("uploading a purged document again with « conserver » restores it, its report still attached", async () => {
    const owner = await account();
    const first = await storeDocument(owner, file, bytes("f"), "lease", policy(false));
    await finish(first.summary.id);
    await purgeIfDone(query, first.summary.id, work);
    const restored = await storeDocument(owner, file, bytes("f"), "lease", policy(true));
    expect(restored).toMatchObject({ duplicate: false, summary: { id: first.summary.id } });
    expect((await getDocument(owner, first.summary.id)).text).toContain("Loyer");
    expect((await documentStorage(owner, first.summary.id, () => noneStore().describe())).purged).toBe(false);
    expect((await getDocument(owner, first.summary.id)).analyses).toHaveLength(1);
  });

  it("the sweep purges a not-kept document that was never checked, once its deadline has passed", async () => {
    const owner = await account();
    const { summary } = await storeDocument(owner, file, bytes("g"), "lease", policy(false));
    expect(await purgeExpired(query, new Date("2026-10-22T13:00:00Z"), work)).toBe(0);
    expect(await purgeExpired(query, new Date("2026-10-23T12:00:01Z"), work)).toBeGreaterThanOrEqual(1);
    expect((await documentStorage(owner, summary.id, () => noneStore().describe())).purged).toBe(true);
  });
});

/** A check from its start to its end on a document that is not kept (krizaka-internal#8476), against PostgreSQL and a fake Sovkora. */
describe.runIf(enabled)("a failed check, and the same file dropped again (krizaka-internal#8476)", () => {
  const COMPLIANCE = { studio: "compliance-check", jurisdiction: "QC" } as const;
  const file = { name: "bail.txt", type: "text/plain", size: 100 };
  const DAY_MS = 86_400_000;
  /** A lease that holds the passages the recorded report cites. */
  const leaseText = (label: string) => new TextEncoder().encode(leaseLines(label).join("\n"));
  /** What the fake engine answers for each run it started. */
  const runs = new Map<string, "RUNNING" | "SUCCEEDED" | "FAILED">();
  const run = (id: string): RunPayload => ({
    id,
    studioKey: "compliance-check",
    blueprintVersion: "1.0.0",
    status: runs.get(id) ?? "RUNNING",
    outputs: runs.get(id) === "SUCCEEDED" ? [{ key: "report", type: "JSON", value: LEASE_REPORT }] : [],
    ...(runs.get(id) === "FAILED" ? { errorMessage: "UPSTREAM_TIMEOUT" } : {}),
  });

  beforeAll(async () => {
    await migrate();
    await seedDatabase();
    useSovkoraClient({
      startRun: async () => {
        const id = randomUUID();
        runs.set(id, "RUNNING");
        return run(id);
      },
      getRun: async (id: string) => run(id),
    } as never);
  });
  afterAll(() => useSovkoraClient(null));

  /** A self-serve account: one free dossier this month, so a credit that is not given back is seen. */
  const account = async () => {
    const [a] = await query<{ id: string; email: string }>(
      "INSERT INTO accounts (email, password_hash, email_verified_at, terms_accepted_at) VALUES ($1, 'x', now(), now()) RETURNING id, email",
      [`again-${randomUUID()}@verikora.test`],
    );
    return a!;
  };
  const drop = async (owner: string, name: string, choice: { keep?: boolean; now?: Date } = {}) =>
    storeDocument(owner, file, leaseText(name), "lease", {
      keep: choice.keep ?? false,
      store: noneStore(),
      working: await workingStore(),
      now: choice.now ?? new Date(),
      purgeAfterHours: 24,
      tenant: "verikora-dev",
    });
  const start = (owner: string, documentId: string) =>
    startCheck({ id: owner, perspective: null }, documentId, COMPLIANCE, new Date(), "dev");
  const end = async (owner: string, documentId: string, status: "SUCCEEDED" | "FAILED") => {
    const { analysis } = await start(owner, documentId);
    runs.set(analysis.runId!, status);
    return getAnalysis(owner, documentId, analysis.id);
  };
  const place = (owner: string, id: string) => documentStorage(owner, id, () => noneStore().describe());

  it("a check that fails on a document that is kept can be tried again: a new check starts", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "kept", { keep: true });
    expect((await end(owner, summary.id, "FAILED")).status).toBe(ANALYSIS_STATUS.failed);
    expect((await place(owner, summary.id)).purged).toBe(false);
    const again = await start(owner, summary.id);
    expect(again).toMatchObject({ reused: false, analysis: { status: ANALYSIS_STATUS.running } });
  });

  it("the same file dropped again after a failed check erased it starts a new check, and the failed one's credit was given back", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "failed");
    const failed = await end(owner, summary.id, "FAILED");
    expect(failed).toMatchObject({ status: ANALYSIS_STATUS.failed, creditRestored: true });
    expect((await place(owner, summary.id)).purged).toBe(true);
    expect((await entitlementOf(query, owner, new Date())).freeAuditUsed).toBe(false);

    const again = await drop(owner, "failed");
    expect(again).toMatchObject({ duplicate: false, summary: { id: summary.id } });
    const second = await end(owner, summary.id, "SUCCEEDED");
    expect(second.status).toBe(ANALYSIS_STATUS.succeeded);
    expect((await place(owner, summary.id)).purged).toBe(true);
    const { analyses } = await getDocument(owner, summary.id);
    expect(analyses.map((a) => a.id)).toEqual([second.id, failed.id]);
  });

  it("the same file dropped again while it is still there is said to be there, and leads to it", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "there");
    const before = await place(owner, summary.id);
    expect(await drop(owner, "there", { keep: true })).toMatchObject({
      duplicate: true,
      summary: { id: summary.id },
    });
    expect(await place(owner, summary.id)).toEqual(before);
  });

  it("a check started twice at the same moment runs once and reserves one credit", async () => {
    const { id: owner } = await account();
    // Two free dossiers' worth of credit: a second reservation would go through, and be seen.
    await seedAudits(owner, { credits: 2, freeUsed: true });
    const { summary } = await drop(owner, "twice", { keep: true });
    const started = await Promise.allSettled([start(owner, summary.id), start(owner, summary.id)]);
    expect(started.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    expect(started.find((s) => s.status === "rejected")).toMatchObject({
      reason: { status: 409, body: { code: "ALREADY_RUNNING" } },
    });
    expect((await getDocument(owner, summary.id)).analyses).toHaveLength(1);
    expect((await entitlementOf(query, owner, new Date())).credits).toBe(1);
  });

  it("the last credit, spent by the first of two clicks, never sends the second one to the payment page", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "last credit", { keep: true });
    await start(owner, summary.id);
    await expect(start(owner, summary.id)).rejects.toMatchObject({ body: { code: "ALREADY_RUNNING" } });
  });

  it("a document dropped again takes the choice and the date of this drop", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "choice", { keep: true, now: NOW });
    await query("UPDATE documents SET storage = 'none' WHERE id = $1", [summary.id]);
    await purgeIfDone(query, summary.id, workingStore);
    const later = new Date(NOW.getTime() + 3 * DAY_MS);
    await drop(owner, "choice", { now: later });
    expect(await place(owner, summary.id)).toMatchObject({
      storage: { kind: "none" },
      purged: false,
      retainUntil: new Date(later.getTime() + DAY_MS).toISOString(),
    });
    const consent = async () =>
      (
        await query<{ at: Date | null }>("SELECT keep_consent_at AS at FROM documents WHERE id = $1", [summary.id])
      )[0]!.at?.toISOString() ?? null;
    expect(await consent()).toBeNull();

    await purgeIfDone(query, summary.id, workingStore);
    const last = new Date(later.getTime() + DAY_MS);
    await drop(owner, "choice", { keep: true, now: last });
    expect(await place(owner, summary.id)).toMatchObject({ storage: { kind: "database" }, retainUntil: null });
    expect(await consent()).toBe(last.toISOString());
  });

  it("a document dropped again keeps the name and the type a person gave it", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "named");
    await end(owner, summary.id, "FAILED");
    await renameDocument(query, owner, summary.id, "Bail du 4 et demi");
    const again = await storeDocument(
      owner,
      file,
      leaseText("named"),
      "auto",
      {
        keep: false,
        store: noneStore(),
        working: await workingStore(),
        now: new Date(),
        purgeAfterHours: 24,
        tenant: "verikora-dev",
      },
      undefined,
      { defer: true },
    );
    await again.finish!();
    expect(await getDocument(owner, summary.id)).toMatchObject({
      title: "Bail du 4 et demi",
      kind: "lease",
      extraction: "done",
      hasText: true,
    });
  });

  it("a file dropped again for a check that failed is still there once another check's recent report is offered", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "recent");
    const report = await end(owner, summary.id, "SUCCEEDED");
    await drop(owner, "recent");
    expect(await start(owner, summary.id)).toMatchObject({ reused: true, analysis: { id: report.id } });
    const waiting = await place(owner, summary.id);
    expect(waiting.purged).toBe(false);
    expect(waiting.retainUntil).not.toBeNull();

    // The authenticity check reads a PDF: the fake engine looks at no byte of it.
    await query("UPDATE documents SET mime_type = 'application/pdf' WHERE id = $1", [summary.id]);
    const authenticity = { studio: "document-authenticity" } as const;
    const other = await startCheck({ id: owner, perspective: null }, summary.id, authenticity, new Date(), "dev");
    expect(other.reused).toBe(false);
  });

  it("a check asked at another date runs at that date, and the same date asked again costs nothing (krizaka-internal#8534)", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "dated", { keep: true });
    await end(owner, summary.id, "SUCCEEDED");
    const ask = () =>
      startCheck(
        { id: owner, perspective: null },
        summary.id,
        { ...COMPLIANCE, asOf: "2026-03-01" },
        new Date(),
        "dev",
      );
    const { analysis, reused } = await ask();
    expect(reused).toBe(false);
    expect(await query("SELECT inputs->>'asOf' AS as_of FROM analyses WHERE id = $1", [analysis.id])).toEqual([
      { as_of: "2026-03-01" },
    ]);
    runs.set(analysis.runId!, "SUCCEEDED");
    await getAnalysis(owner, summary.id, analysis.id);
    const spent = await entitlementOf(query, owner, new Date());
    expect(await ask()).toMatchObject({ reused: true, analysis: { id: analysis.id } });
    expect(await entitlementOf(query, owner, new Date())).toEqual(spent);
  });

  it("a report shared with someone stays theirs once its file is dropped again", async () => {
    const owner = await account();
    const guest = await account();
    const { summary } = await drop(owner.id, "shared");
    const report = await end(owner.id, summary.id, "SUCCEEDED");
    await createGrant(owner, summary.id, report.id, { email: guest.email, expiresAt: null }, new Date());
    const { sha256 } = await getDocument(owner.id, summary.id);
    await drop(owner.id, "shared");
    const target = await loadTarget(report.runId!, sha256);
    expect(accessTo(target!, guest, new Date())).toMatchObject({ allowed: true, via: "grant" });
    await expect(getDocument(guest.id, summary.id)).rejects.toMatchObject({ status: 404 });
  });

  it("deleting the account takes a document dropped again with it: its file leaves the store, its row and its reports go", async () => {
    const { id: owner } = await account();
    const { summary } = await drop(owner, "account");
    await end(owner, summary.id, "FAILED");
    await drop(owner, "account");
    const [row] = await query<{ object_key: string }>("SELECT object_key FROM documents WHERE id = $1", [summary.id]);
    const store = (await workingStore())!;
    expect(await store.get(row!.object_key)).not.toBeNull();
    await eraseAccount({ query, stores: () => store }, owner);
    expect(await store.get(row!.object_key)).toBeNull();
    expect(await query("SELECT 1 FROM documents WHERE id = $1", [summary.id])).toHaveLength(0);
    expect(await query("SELECT 1 FROM analyses WHERE document_id = $1", [summary.id])).toHaveLength(0);
  });
});
