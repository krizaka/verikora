import { hashPassword, postgresAccounts, verifyPassword } from "@krizaka/auth";
import { after } from "next/server";

import { PRODUCT_NAME } from "@/lib/brand";
import { query, transaction } from "@/lib/db";
import { env } from "@/lib/env";
import { logError } from "@/lib/log";
import { fromAuthMail, type Mailer, mailerFor } from "@/lib/mailer";
import { resetLinkMinutes } from "@/lib/password-reset";
import { tokenHash } from "@/lib/session";

/**
 * The deployment's mailer, once the answer has left: a person who is not signed in never waits for the mail provider, and its failure never
 * changes their answer (krizaka-internal#8770). A mail that fails is logged by its kind only: the provider's words often name the recipient.
 */
export const mailAfterAnswer = (): Mailer => {
  const mailer = mailerFor(env());
  return async (mail) =>
    after(async () => {
      try {
        await mailer(mail);
      } catch (error) {
        logError(`account mail ${mail.kind}: not sent (${error instanceof Error ? error.name : "unknown"})`);
      }
    });
};

/** The account service of this deployment (the edge wires the adapter: its data store, the mailer, the password hashing). */
export const accountService = (options: { passwordResetTtlMinutes?: number; mailer?: Mailer } = {}) => {
  const e = env();
  const mailer = options.mailer ?? mailerFor(e);
  return postgresAccounts({
    query: async (sql, params) => query(sql, params) as never,
    transaction: (work) => transaction((run) => work(run as never)),
    passwordResetTtlMinutes: options.passwordResetTtlMinutes,
    mail: (mail) => mailer(fromAuthMail(mail)),
    baseUrl: e.APP_PUBLIC_URL,
    product: PRODUCT_NAME,
    tokenPrefix: "ye",
    tokenHash: (token) => tokenHash(token),
    passwords: { hash: hashPassword, verify: verifyPassword },
  });
};

/** Whether e-mails can be sent (no key, no e-mail change: it fails closed, like sign-up). */
export const mailConfigured = () => {
  const e = env();
  return e.MAIL_PROVIDER === "mailgun" && !!e.MAIL_API_KEY && !!e.MAIL_DOMAIN;
};

/** The account service for the forgot-password flow: the link lives as long as the `auth.passwordResetMinutes` setting says, and its mail leaves after the answer. */
export const resetAccountService = async () =>
  accountService({ passwordResetTtlMinutes: await resetLinkMinutes(), mailer: mailAfterAnswer() });
