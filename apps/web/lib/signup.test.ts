import { verifyPassword } from "@krizaka/auth";
import type { Query } from "@krizaka/db";
import { renderEmail } from "@krizaka/email";
import { describe, expect, it } from "vitest";

import { BRAND_ID } from "@/lib/brand";

import type { AccountMail } from "./mailer";
import {
  isVerifyToken,
  newVerifyToken,
  openAccountBody,
  signUp,
  signUpBody,
  TERMS_VERSION,
  VERIFY_TTL_HOURS,
  verifyEmail,
} from "./signup";

interface Account {
  id: string;
  email: string;
  email_verified_at: Date | null;
  password_hash?: string | null;
  terms_version?: string;
  terms_accepted_at?: Date;
}

/** An in-memory stand-in for the tables the sign-up touches. */
function fakeDb() {
  const accounts: Account[] = [];
  const tokens: { account_id: string; token_hash: string; expires_at: Date; used_at: Date | null }[] = [];
  const sessions: { account_id: string }[] = [];
  const mails: AccountMail[] = [];
  const answers: [start: string, answer: (v: unknown[]) => object[]][] = [
    ["SELECT id, email_verified_at", ([email]) => accounts.filter((a) => a.email === email)],
    [
      "INSERT INTO accounts",
      ([email]) => {
        if (accounts.some((x) => x.email === email)) {
          return [];
        }
        const a = { id: `acc-${accounts.length + 1}`, email: String(email), email_verified_at: null };
        accounts.push(a);
        return [];
      },
    ],
    ["SELECT a.id FROM accounts a JOIN email_verifications", () => []],
    [
      "INSERT INTO email_verifications",
      ([account, hash, at, hours]) => {
        tokens.push({
          account_id: String(account),
          token_hash: String(hash),
          expires_at: new Date((at as Date).getTime() + Number(hours) * 3_600_000),
          used_at: null,
        });
        return [];
      },
    ],
    [
      "UPDATE email_verifications SET used_at = $2 WHERE token_hash",
      ([hash, at]) => {
        const t = tokens.find((x) => x.token_hash === hash && !x.used_at && x.expires_at > (at as Date));
        if (!t) {
          return [];
        }
        t.used_at = at as Date;
        return [{ account_id: t.account_id, pilot_code: null }];
      },
    ],
    [
      "UPDATE email_verifications SET used_at = $2 WHERE account_id",
      ([account, at]) => {
        for (const t of tokens.filter((x) => x.account_id === account && !x.used_at)) {
          t.used_at = at as Date;
        }
        return [];
      },
    ],
    [
      "UPDATE accounts SET",
      ([id, , password_hash, terms_version, at]) => {
        const a = accounts.find((x) => x.id === id && !x.email_verified_at);
        if (!a) {
          return [];
        }
        Object.assign(a, { password_hash, terms_version, terms_accepted_at: at, email_verified_at: at });
        return [{ id: a.id }];
      },
    ],
    [
      "DELETE FROM sessions",
      ([account]) => {
        sessions.splice(0, sessions.length, ...sessions.filter((x) => x.account_id !== account));
        return [];
      },
    ],
  ];
  const query = (async (text: string, values: unknown[] = []) => {
    const known = answers.find(([start]) => text.startsWith(start));
    if (!known) {
      throw new Error(`unexpected SQL: ${text}`);
    }
    return known[1](values);
  }) as unknown as Query;
  return {
    accounts,
    sessions,
    tokens,
    mails,
    deps: { query, mail: async (m: AccountMail) => void mails.push(m), baseUrl: "https://www.verikora.com" },
    open: (token: string, password: string, now: Date) =>
      verifyEmail(
        { run: (work) => work(query) },
        token,
        openAccountBody.parse({ password, locale: "fr", acceptTerms: true, acceptPrivacy: true }),
        now,
      ),
    /** The token of the nth link mailed. */
    link: (n: number) => new URL(mails[n]!.url).searchParams.get("token")!,
  };
}
const input = signUpBody.parse({ email: " Eric@Example.com ", locale: "fr" });
const NOW = new Date("2026-10-21T12:00:00Z");
const FIRST = "the first long phrase";
const SECOND = "the second long phrase";

describe("sign-up", () => {
  it("refuses an account that has not accepted the terms and the privacy notice, or has a short password", () => {
    const good = { password: FIRST, locale: "fr", acceptTerms: true, acceptPrivacy: true };
    expect(openAccountBody.safeParse(good).success).toBe(true);
    expect(openAccountBody.safeParse({ ...good, acceptTerms: false }).success).toBe(false);
    expect(openAccountBody.safeParse({ ...good, acceptPrivacy: false }).success).toBe(false);
    expect(openAccountBody.safeParse({ ...good, password: "short" }).success).toBe(false);
    expect(input.email).toBe("eric@example.com");
  });

  it("keeps an unconfirmed address and mails one link that opens its account once", async () => {
    const db = fakeDb();
    await signUp(db.deps, input, NOW);
    expect(db.accounts).toEqual([{ id: "acc-1", email: "eric@example.com", email_verified_at: null }]);
    expect(db.mails).toHaveLength(1);
    expect(db.mails[0]).toMatchObject({
      kind: "confirmEmail",
      to: "eric@example.com",
      locale: "fr",
      hours: VERIFY_TTL_HOURS,
    });
    const token = db.link(0);
    expect(isVerifyToken(token)).toBe(true);
    expect(db.tokens[0]!.expires_at.getTime() - NOW.getTime()).toBe(VERIFY_TTL_HOURS * 3_600_000);
    expect(db.tokens[0]!.token_hash).not.toContain(token); // only a keyed hash is kept
    expect(await db.open(token, FIRST, NOW)).toBe("VERIFIED");
    expect(db.accounts[0]!.email_verified_at).toEqual(NOW);
    expect(await db.open(token, SECOND, NOW)).toBe("INVALID"); // single use
  });

  it("the password of the confirmed form is the only one that signs in", async () => {
    const db = fakeDb();
    await signUp(db.deps, input, NOW);
    await signUp(db.deps, input, NOW);
    db.sessions.push({ account_id: "acc-1" }, { account_id: "someone-else" });
    expect(await db.open(db.link(1), SECOND, NOW)).toBe("VERIFIED");
    // The other link of the address no longer works, and it changes nothing.
    expect(await db.open(db.link(0), FIRST, NOW)).toBe("INVALID");
    const hash = db.accounts[0]!.password_hash!;
    expect(await verifyPassword(SECOND, hash)).toBe(true);
    expect(await verifyPassword(FIRST, hash)).toBe(false);
    expect(db.sessions).toEqual([{ account_id: "someone-else" }]);
  });

  it("a link alone never opens an account with another person's password", async () => {
    const db = fakeDb();
    // Someone else types the address, and a password in case a caller still sends one.
    const strangers = signUpBody.parse({ email: "eric@example.com", locale: "fr", password: FIRST });
    expect(strangers).not.toHaveProperty("password");
    await signUp(db.deps, strangers, NOW);
    // An account left by the former form carries a stranger's password: it is replaced too.
    db.accounts[0]!.password_hash = "a stranger's";
    await db.open(db.link(0), SECOND, NOW);
    expect(await verifyPassword(SECOND, db.accounts[0]!.password_hash!)).toBe(true);
  });

  it("the acceptance recorded is the one of the confirmed form", async () => {
    const db = fakeDb();
    await signUp(db.deps, input, NOW);
    Object.assign(db.accounts[0]!, { terms_version: "2026-01-01", terms_accepted_at: NOW });
    const later = new Date(NOW.getTime() + 3_600_000);
    await db.open(db.link(0), SECOND, later);
    expect(db.accounts[0]).toMatchObject({ terms_version: TERMS_VERSION, terms_accepted_at: later });
  });

  it("a waiting link never changes an account confirmed meanwhile, by an invitation for example", async () => {
    const db = fakeDb();
    await signUp(db.deps, input, NOW);
    Object.assign(db.accounts[0]!, { email_verified_at: NOW, password_hash: "the owner's" });
    expect(await db.open(db.link(0), FIRST, NOW)).toBe("INVALID");
    expect(db.accounts[0]!.password_hash).toBe("the owner's");
  });

  it("refuses an expired link and a malformed one", async () => {
    const db = fakeDb();
    await signUp(db.deps, input, NOW);
    const late = new Date(NOW.getTime() + (VERIFY_TTL_HOURS + 1) * 3_600_000);
    expect(await db.open(db.link(0), FIRST, late)).toBe("INVALID");
    expect(await db.open("nope", FIRST, NOW)).toBe("INVALID");
  });

  it("does not reveal an existing account: nothing is created, nothing is sent", async () => {
    const db = fakeDb();
    db.accounts.push({ id: "acc-0", email: "eric@example.com", email_verified_at: new Date() });
    expect(await signUp(db.deps, input, new Date())).toEqual({ accountId: null });
    expect(db.mails).toHaveLength(0);
    expect(db.accounts).toHaveLength(1);
  });

  it("re-sends a link for an account that never confirmed, without a second account", async () => {
    const db = fakeDb();
    await signUp(db.deps, input, new Date());
    await signUp(db.deps, input, new Date());
    expect(db.accounts).toHaveLength(1);
    expect(db.mails).toHaveLength(2);
    expect(new Set(db.tokens.map((t) => t.token_hash)).size).toBe(2);
  });

  // TODO(krizaka-internal#2038): @krizaka/email still renders the code name; the package must read @krizaka/org.
  it("the mail promises nothing about the check, in its language: it confirms an address, in Verikora's brand and no other", async () => {
    for (const locale of ["fr", "en"] as const) {
      const mail = await renderEmail(
        "confirmEmail",
        { brand: BRAND_ID, confirmUrl: "https://www.verikora.com/fr/verify-email?token=x", hours: VERIFY_TTL_HOURS },
        { locale },
      );
      expect(mail.text).toContain("Verikora");
      expect(mail.text).not.toMatch(/conforme|compliant|garanti|guarantee|approuv|approved/i);
      expect(mail.html + mail.text).not.toMatch(/Sovkora|Folioviv/);
    }
    expect(newVerifyToken()).not.toBe(newVerifyToken());
  });
});
