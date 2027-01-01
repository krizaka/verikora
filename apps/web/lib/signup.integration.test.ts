import { randomUUID } from "node:crypto";

import { verifyPassword } from "@krizaka/auth";
import { beforeAll, describe, expect, it } from "vitest";

import { migrate, query, transaction } from "./db";
import type { AccountMail } from "./mailer";
import { openAccountBody, signUp, signUpBody, VERIFY_TTL_HOURS, verifyEmail } from "./signup";

/**
 * The guards of a sign-up's link, held by the statements themselves (krizaka-internal#8149): an in-memory table would apply the rules for
 * them. Real PostgreSQL (DATABASE_IT=1 DATABASE_URL=…).
 */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;
const FIRST = "the first long phrase";
const SECOND = "the second long phrase";

describe.runIf(enabled)("a sign-up's link on a real database (krizaka-internal#8149)", () => {
  beforeAll(async () => {
    await migrate();
  });
  const now = new Date();
  const person = () => {
    const email = `signup-${randomUUID()}@verikora.test`;
    const mails: AccountMail[] = [];
    const ask = () =>
      signUp(
        { query, mail: async (m) => void mails.push(m), baseUrl: "https://verikora.test" },
        signUpBody.parse({ email, locale: "fr" }),
        now,
      );
    return { email, ask, link: (n: number) => new URL(mails[n]!.url).searchParams.get("token")!, mails };
  };
  const open = (token: string, password: string, at = now) =>
    verifyEmail(
      { run: transaction },
      token,
      openAccountBody.parse({ password, locale: "fr", acceptTerms: true, acceptPrivacy: true }),
      at,
    );
  const accountOf = async (email: string) =>
    (
      await query<{ id: string; password_hash: string | null; email_verified_at: Date | null }>(
        "SELECT id, password_hash, email_verified_at FROM accounts WHERE email = $1",
        [email],
      )
    )[0]!;

  it("opens the account once: a used link and the address's other links change nothing", async () => {
    const who = person();
    await who.ask();
    await who.ask();
    expect(await open(who.link(1), SECOND)).toBe("VERIFIED");
    expect(await open(who.link(1), FIRST)).toBe("INVALID");
    expect(await open(who.link(0), FIRST)).toBe("INVALID");
    expect(await verifyPassword(SECOND, (await accountOf(who.email)).password_hash!)).toBe(true);
  });

  it("refuses a link past its time", async () => {
    const who = person();
    await who.ask();
    const late = new Date(now.getTime() + (VERIFY_TTL_HOURS * 60 + 1) * 60_000);
    expect(await open(who.link(0), FIRST, late)).toBe("INVALID");
    expect(await accountOf(who.email)).toMatchObject({ password_hash: null, email_verified_at: null });
  });

  it("leaves an account confirmed meanwhile as it is, sessions included", async () => {
    const who = person();
    await who.ask();
    const { id } = await accountOf(who.email);
    await query("UPDATE accounts SET password_hash = 'the owner''s', email_verified_at = $2 WHERE id = $1", [id, now]);
    const session = `s-${randomUUID()}`;
    await query("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1, $2, now() + interval '1 day')", [
      session,
      id,
    ]);
    expect(await open(who.link(0), FIRST)).toBe("INVALID");
    expect((await accountOf(who.email)).password_hash).toBe("the owner's");
    expect(await query("SELECT 1 FROM sessions WHERE token_hash = $1", [session])).toHaveLength(1);
  });

  it("ends the sessions left on the address when its link opens the account", async () => {
    const who = person();
    await who.ask();
    const { id } = await accountOf(who.email);
    await query("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1, $2, now() + interval '1 day')", [
      `s-${randomUUID()}`,
      id,
    ]);
    expect(await open(who.link(0), FIRST)).toBe("VERIFIED");
    expect(await query("SELECT 1 FROM sessions WHERE account_id = $1", [id])).toHaveLength(0);
  });

  it("two links of one address opened together: one opens the account, the other is told that its link no longer works", async () => {
    for (let pair = 0; pair < 10; pair += 1) {
      const who = person();
      await who.ask();
      await who.ask();
      const answers = await Promise.all([open(who.link(0), FIRST), open(who.link(1), SECOND)]);
      expect([...answers].sort()).toEqual(["INVALID", "VERIFIED"]);
      const kept = answers[0] === "VERIFIED" ? FIRST : SECOND;
      expect(await verifyPassword(kept, (await accountOf(who.email)).password_hash!)).toBe(true);
    }
  }, 60_000);

  it("two sign-ups of a new address at once are both accepted, on one account", async () => {
    for (let pair = 0; pair < 10; pair += 1) {
      const who = person();
      const [a, b] = await Promise.all([who.ask(), who.ask()]);
      expect(a.accountId).not.toBeNull();
      expect(b.accountId).toBe(a.accountId);
      expect(who.mails).toHaveLength(2);
    }
  });
});
