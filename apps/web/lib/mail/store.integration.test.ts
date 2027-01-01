import { dbMailStore, hashAddress } from "@krizaka/mail";
import { beforeAll, describe, expect, it } from "vitest";

import { migrate, query, transaction } from "../db";
import { MIGRATIONS } from "../migrations";
import { mailStore, pgSuppression } from "./store";

/** The mail memory in PostgreSQL (verikora#48, krizaka-internal#8782): CI's service; locally DATABASE_IT=1 DATABASE_URL=…. */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

describe.runIf(enabled)("the suppression list and the links already mailed", () => {
  beforeAll(async () => {
    await migrate();
  });

  it("remembers an address the provider reported, whatever its case, and keeps its hash only", async () => {
    const email = `Bounced-${stamp}@Example.test`;
    expect(await pgSuppression.has(email)).toBe(false);
    await pgSuppression.add(email, "bounce");
    await pgSuppression.add(email, "complaint");
    expect(await pgSuppression.has(email.toLowerCase())).toBe(true);
    expect(await pgSuppression.has(`other-${stamp}@example.test`)).toBe(false);
    const rows = await query<{ address_hash: string; reason: string }>(
      "SELECT address_hash, reason FROM mail.suppression WHERE address_hash = $1",
      [hashAddress(email)],
    );
    expect(rows).toEqual([{ address_hash: hashAddress(email), reason: "bounce" }]);
  });

  it("an address suppressed before the move stays suppressed", async () => {
    const move = MIGRATIONS.find((m) => m.version === "0017_mail_memory_moves")!.sql;
    const undo = new Error("the move is undone");
    const email = `before-${stamp}@example.test`;
    const key = `passwordReset:${stamp}`;
    const work = transaction(async (run) => {
      // The two tables as 0001 made them, with what they held.
      await run(
        "CREATE TABLE public.mail_intentions (key text PRIMARY KEY, claimed_at timestamptz DEFAULT now() NOT NULL)",
      );
      await run(
        "CREATE TABLE public.mail_suppressions (email text PRIMARY KEY, reason text NOT NULL, at timestamptz DEFAULT now() NOT NULL)",
      );
      await run("INSERT INTO public.mail_suppressions (email, reason) VALUES ($1, 'unsubscribed')", [email]);
      await run("INSERT INTO public.mail_intentions (key) VALUES ($1)", [key]);
      await run("DELETE FROM public.app_settings WHERE key IN ('mail.testAddresses', 'mail.allowlist')");
      await run(
        `INSERT INTO public.app_settings (scope, key, value) VALUES ('global', 'mail.testAddresses', '"a@example.test"')`,
      );
      await run(
        "INSERT INTO public.settings_audit (actor_label, scope, key) VALUES ('admin', 'global', 'mail.testAddresses')",
      );
      await run(move);
      expect(await run("SELECT 1 FROM public.settings_audit WHERE key = 'mail.testAddresses'")).toEqual([]);
      const store = dbMailStore(run);
      expect(await store.isSuppressed(hashAddress(email))).toBe(true);
      expect(await store.hasKey(key)).toBe(true);
      const [setting] = await run<{ value: string }>(
        "SELECT value FROM public.app_settings WHERE key = 'mail.allowlist'",
      );
      expect(setting?.value).toBe("a@example.test");
      const [left] = await run<{ gone: boolean }>("SELECT to_regclass('public.mail_suppressions') IS NULL AS gone");
      expect(left?.gone).toBe(true);
      throw undo;
    });
    await expect(work).rejects.toBe(undo);
  });

  it("claims a link once, and the log and the old links go after the retention", async () => {
    const key = `confirmEmail:${stamp}`;
    const long = new Date("2020-01-01T00:00:00Z");
    expect(await mailStore.claimKey(key, long)).toBe(true);
    expect(await mailStore.claimKey(key, long)).toBe(false);
    await mailStore.purgeBefore(new Date("2020-01-02T00:00:00Z"));
    expect(await mailStore.hasKey(key)).toBe(false);
  });
});
