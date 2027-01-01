import crypto from "node:crypto";

import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@krizaka/auth";
import type { Query } from "@krizaka/db";
import type { QueryResultRow } from "pg";
import { z } from "zod";

import type { Mailer } from "./mailer";
import { tokenHash } from "./session";

/**
 * Self-serve sign-up, for Verikora only (decision 2026-10-21). The form takes an address and nothing that could open an account: anyone can type someone else's.
 * The mailed link (random token, kept as a keyed hash, 24 h, single use) proves the mailbox, and its page takes the password and the acceptance of the terms and the
 * privacy notice (version and date kept). The answer never tells whether an address already has an account (no enumeration).
 */
// @fixed: the lifetime of a verification link, a security parameter
export const VERIFY_TTL_HOURS = 24;
/** The version of the terms and privacy notice the person accepted: change it when either text changes (lib/terms.test.ts holds it). */
export const TERMS_VERSION = "2026-12-25-draft";

const locale = z.enum(["en", "fr"]).default("fr");

export const signUpBody = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  locale,
  /** The pilot code the person typed (optional): checked by the route before any account, redeemed when the address is confirmed. */
  pilotCode: z.string().trim().min(1).max(80).optional(),
});
export type SignUpInput = z.infer<typeof signUpBody>;

/** What opens an account, given by the person a mailed link reached: a sign-up's link or an invitation's. */
export const openAccountBody = z.object({
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
  locale,
  acceptTerms: z.literal(true),
  acceptPrivacy: z.literal(true),
});
export type OpenAccountInput = z.infer<typeof openAccountBody>;

export interface SignUpDeps {
  query: <T extends QueryResultRow>(text: string, values?: unknown[]) => Promise<T[]>;
  mail: Mailer;
  baseUrl: string;
  token?: () => string;
}

export const newVerifyToken = () => `yv1.${crypto.randomBytes(32).toString("base64url")}`;
const VERIFY_TOKEN = /^yv1\.[A-Za-z0-9_-]{43}$/;
export const isVerifyToken = (v: string | undefined | null): v is string => !!v && VERIFY_TOKEN.test(v);

/** Keeps the address, unconfirmed and without a password (or sends a new link to one already kept), and mails the link. Always resolves the same way. */
export async function signUp(deps: SignUpDeps, input: SignUpInput, now: Date): Promise<{ accountId: string | null }> {
  // Two sign-ups of a new address at once: the second finds the first's row, and the answer stays the same.
  await deps.query("INSERT INTO accounts (email, locale) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
    input.email,
    input.locale,
  ]);
  const [account] = await deps.query<{ id: string; email_verified_at: Date | null }>(
    "SELECT id, email_verified_at FROM accounts WHERE email = $1",
    [input.email],
  );
  if (!account || account.email_verified_at) {
    // a real account: say nothing, send nothing
    return { accountId: null };
  }
  const { id } = account;
  const token = (deps.token ?? newVerifyToken)();
  await deps.query(
    "INSERT INTO email_verifications (account_id, token_hash, expires_at, pilot_code) VALUES ($1, $2, $3::timestamptz + make_interval(hours => $4), $5)",
    [id, tokenHash(token), now, VERIFY_TTL_HOURS, input.pilotCode ?? null],
  );
  const url = `${deps.baseUrl.replace(/\/$/, "")}/${input.locale}/verify-email?token=${encodeURIComponent(token)}`;
  await deps.mail({ kind: "confirmEmail", to: input.email, locale: input.locale, url, hours: VERIFY_TTL_HOURS });
  return { accountId: id };
}

export interface VerifyDeps {
  run: <T>(work: (tx: Query) => Promise<T>) => Promise<T>;
  /** Redeems the pilot code typed at sign-up, once the address is confirmed. A refusal never undoes the confirmation: it is the caller's to record. */
  redeemPilot?: (accountId: string, code: string) => Promise<void>;
}

/**
 * Opens the account of a link (single use, not expired) with the password and the acceptance typed on the link's page: whatever an earlier form left is replaced, the
 * address's other links and sessions end. An account confirmed meanwhile keeps its password: a link still waiting never changes it.
 */
export async function verifyEmail(
  deps: VerifyDeps,
  token: string,
  input: OpenAccountInput,
  now: Date,
): Promise<"VERIFIED" | "INVALID"> {
  if (!isVerifyToken(token)) {
    return "INVALID";
  }
  const passwordHash = await hashPassword(input.password);
  const opened = await deps.run(async (tx) => {
    // The account first, then its links: two links of one address opened together wait their turn instead of blocking each other.
    await tx(
      "SELECT a.id FROM accounts a JOIN email_verifications v ON v.account_id = a.id WHERE v.token_hash = $1 FOR UPDATE OF a",
      [tokenHash(token)],
    );
    const [link] = await tx<{ account_id: string; pilot_code: string | null }>(
      "UPDATE email_verifications SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING account_id, pilot_code",
      [tokenHash(token), now],
    );
    if (!link) {
      return null;
    }
    const [account] = await tx<{ id: string }>(
      `UPDATE accounts SET locale = $2, password_hash = $3, terms_version = $4, terms_accepted_at = $5, privacy_accepted_at = $5, email_verified_at = $5
        WHERE id = $1 AND email_verified_at IS NULL RETURNING id`,
      [link.account_id, input.locale, passwordHash, TERMS_VERSION, now],
    );
    if (!account) {
      return null;
    }
    await tx("UPDATE email_verifications SET used_at = $2 WHERE account_id = $1 AND used_at IS NULL", [
      account.id,
      now,
    ]);
    await tx("DELETE FROM sessions WHERE account_id = $1", [account.id]);
    return { accountId: account.id, pilotCode: link.pilot_code };
  });
  if (!opened) {
    return "INVALID";
  }
  if (opened.pilotCode) {
    await deps.redeemPilot?.(opened.accountId, opened.pilotCode);
  }
  return "VERIFIED";
}
