import { randomUUID } from "node:crypto";

import { ANALYSIS_STATUS, type RunPayload, type StartAnalysis } from "@verikora/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { applyPaymentEvent, entitlementOf } from "./billing";
import { startCheck } from "./checks";
import { migrate, query, transaction, withNamedLock } from "./db";
import { getDocument } from "./documents";
import { seedDatabase } from "./flows";
import { useSovkoraClient } from "./sovkora";

/**
 * Two starts of one check at the same instant — two tabs, two devices — are one check, one row and one audit
 * (krizaka-internal#8167). Real PostgreSQL (DATABASE_IT=1 DATABASE_URL=…), a fake Sovkora and a fake card processor.
 */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;

const processor = vi.hoisted(() => ({ calls: [] as string[], includedDossiers: null as number | null }));
vi.mock("../app/overage-biller", () => ({
  overageBiller: () => ({
    charge: async ({ key }: { key: string }) => {
      processor.calls.push("charge");
      return { ref: `in_${key}` };
    },
    refund: async () => void processor.calls.push("refund"),
    isDeclined: () => false,
  }),
}));
vi.mock("./prices/caps", async (original) => {
  const real = await original<typeof import("./prices/caps")>();
  return {
    capsFor: (...args: Parameters<typeof real.capsFor>) =>
      processor.includedDossiers === null
        ? real.capsFor(...args)
        : () => ({ perMonth: processor.includedDossiers!, perDay: 0, freeDossiers: 0, overageCents: 300 }),
  };
});

describe.runIf(enabled)("two starts of one check at once (krizaka-internal#8167)", () => {
  const sovkora = { runs: new Map<string, string>(), refuse: false };
  const run = (id: string): RunPayload => ({
    id,
    studioKey: "compliance-check",
    blueprintVersion: "1.0.0",
    status: sovkora.runs.get(id)!,
    outputs: [],
  });
  const REQUEST = { studio: "compliance-check", jurisdiction: "CA-QC" } as never;

  beforeAll(async () => {
    await migrate();
    await seedDatabase();
    useSovkoraClient({
      startRun: async () => {
        // The answer takes a moment, as the real one: the second start comes while the first has no row yet.
        await new Promise((done) => setTimeout(done, 100));
        if (sovkora.refuse) {
          throw new Error("Sovkora does not answer");
        }
        const id = `run-${randomUUID()}`;
        sovkora.runs.set(id, "RUNNING");
        return run(id);
      },
      getRun: async (id: string) => run(id),
    } as never);
  });
  afterAll(() => useSovkoraClient(null));
  beforeEach(() => {
    sovkora.refuse = false;
    processor.calls.length = 0;
    processor.includedDossiers = null;
  });

  /** A person who signed up: one free audit this month. */
  const account = async () => {
    const [row] = await query<{ id: string }>(
      "INSERT INTO accounts (email, password_hash, email_verified_at, terms_accepted_at) VALUES ($1, 'x', now(), now()) RETURNING id",
      [`start-${randomUUID()}@verikora.test`],
    );
    return { id: row!.id, perspective: null };
  };
  const lease = async (owner: string) => {
    const text = "BAIL DE LOGEMENT. Le loyer est de 1 200 $ par mois, payable le premier jour du mois.";
    const [row] = await query<{ id: string }>(
      "INSERT INTO documents (owner_id, title, filename, mime_type, kind, size_bytes, sha256, content, text) VALUES ($1, 'Bail', 'bail.txt', 'text/plain', 'lease', $2, $3, $4, $5) RETURNING id",
      [owner, text.length, randomUUID().replaceAll("-", "").padEnd(64, "0"), Buffer.from(text), text],
    );
    return row!.id;
  };
  const start = (who: Awaited<ReturnType<typeof account>>, document: string) =>
    startCheck(who, document, REQUEST, new Date(), "dev");
  const codeOf = (result: PromiseSettledResult<unknown>) =>
    result.status === "fulfilled" ? "started" : ((result.reason as { body?: { code?: string } }).body?.code ?? "?");
  const both = async (who: Awaited<ReturnType<typeof account>>, document: string) =>
    (await Promise.allSettled([start(who, document), start(who, document)])).map(codeOf).sort();
  const rowsOf = (document: string) =>
    query<{ id: string; status: string; billed_via: string }>(
      "SELECT id, status, billed_via FROM analyses WHERE document_id = $1",
      [document],
    );
  const pay = async (owner: string, event: Record<string, unknown>) =>
    applyPaymentEvent(transaction, {
      id: `evt-${randomUUID()}`,
      accountId: owner,
      customerId: `cus-${owner}`,
      paymentRef: null,
      invoiceRef: null,
      amountTotal: null,
      amountDiscount: 0,
      currency: null,
      metadata: {},
      ...event,
    } as never);

  it("make one row and spend one audit, and the second person is told that the check runs", async () => {
    const who = await account();
    for (let n = 0; n < 2; n += 1) {
      await pay(who.id, { type: "payment_paid", kind: "audit" });
    }
    const before = (await entitlementOf(query, who.id, new Date())).credits;
    const document = await lease(who.id);
    expect(await both(who, document)).toEqual(["ALREADY_RUNNING", "started"]);
    expect(await rowsOf(document)).toHaveLength(1);
    const after = (await entitlementOf(query, who.id, new Date())).credits;
    // The month's free audit goes first: the credits bought are untouched, and a second audit would have taken one.
    expect(after).toBe(before);
  });

  it.each(["FR", "BE-WAL"])(
    "a lease a person of %s names on a text that could not be placed starts under their law",
    async (jurisdiction) => {
      const who = await account();
      const document = await lease(who.id);
      await query("UPDATE documents SET kind = 'other' WHERE id = $1", [document]);
      const law = { studio: "compliance-check", jurisdiction } as const;
      const ask = (request: StartAnalysis) => startCheck(who, document, request, new Date(), "dev");
      // No ruleset names the law of these leases: with no type either, nobody said that it is a lease.
      expect((await Promise.allSettled([ask(law as StartAnalysis)])).map(codeOf)).toEqual(["KIND_NOT_VERIFIED"]);
      expect(await ask({ ...law, documentType: "lease" } as StartAnalysis)).toMatchObject({ reused: false });
      expect(await getDocument(who.id, document)).toMatchObject({ kind: "lease", kindNamed: true });
    },
  );

  it("with one audit left, the second start never shows the payment screen", async () => {
    const who = await account();
    const document = await lease(who.id);
    expect(await both(who, document)).toEqual(["ALREADY_RUNNING", "started"]);
    expect((await Promise.allSettled([start(who, document)])).map(codeOf)).toEqual(["ALREADY_RUNNING"]);
  });

  it("beyond the volume of a Pro account, the one charge stays", async () => {
    const who = await account();
    await pay(who.id, { type: "subscription_started", subscriptionId: `sub-${who.id}` });
    await pay(who.id, {
      type: "subscription_changed",
      subscriptionId: `sub-${who.id}`,
      status: "active",
      active: true,
      cancelAtPeriodEnd: false,
      periodEnd: Math.floor(Date.now() / 1000) + 86_400 * 30,
    });
    processor.includedDossiers = 0;
    const document = await lease(who.id);
    expect(await both(who, document)).toEqual(["ALREADY_RUNNING", "started"]);
    expect(processor.calls).toEqual(["charge"]);
    expect(await rowsOf(document)).toMatchObject([{ billed_via: "overage" }]);
  });

  it("a new check starts once the first one is over", async () => {
    for (const status of [ANALYSIS_STATUS.succeeded, ANALYSIS_STATUS.failed, ANALYSIS_STATUS.cancelled]) {
      const who = await account();
      await pay(who.id, { type: "payment_paid", kind: "audit" });
      const document = await lease(who.id);
      await start(who, document);
      // Finished long ago: an identical result of these days would be shown again instead of a new run.
      await query(
        "UPDATE analyses SET status = $2, created_at = now() - interval '2 years', finished_at = now() - interval '2 years' WHERE document_id = $1",
        [document, status],
      );
      await start(who, document);
      expect((await rowsOf(document)).map((r) => r.status).sort()).toEqual([status, "running"].sort());
    }
  });

  it("a start that fails gives its audit back and leaves the way free", async () => {
    const who = await account();
    const document = await lease(who.id);
    sovkora.refuse = true;
    await expect(start(who, document)).rejects.toThrow("Sovkora does not answer");
    sovkora.refuse = false;
    await start(who, document);
    expect(await rowsOf(document)).toHaveLength(1);
  });

  it("starts made by holders of every other lock go on: each kind has its connections", async () => {
    const started = await Promise.all(
      Array.from({ length: 8 }, async (_, n) => {
        const who = await account();
        const document = await lease(who.id);
        return withNamedLock(`start-test-${n}-${who.id}`, () => start(who, document));
      }),
    );
    expect(started.every((s) => s?.reused === false)).toBe(true);
  }, 30_000);
});
