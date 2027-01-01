import crypto from "node:crypto";

import type { Mail as AccountsMail } from "@krizaka/auth";
import { renderEmail } from "@krizaka/email";
import {
  type Clock,
  createMail,
  DELIVERY_STATUS,
  type FetchLike,
  type Mail,
  MAIL_DEFAULTS,
  MailError,
  type MailProvider,
  type MailSettings,
  type MailStore,
  normalizeAddress,
  providerFor,
} from "@krizaka/mail";
import { readMailSettings } from "@krizaka/mail/settings";

import { systemClock } from "@/app/system-clock";
import { BRAND_ID, PRODUCT_NAME } from "@/lib/brand";
import { refuse } from "@/lib/http";
import { currentProductName } from "@/lib/settings/display-name";
import { appSettings } from "@/lib/settings/instance";

import { mailStore } from "./mail/store";

/**
 * Verikora's e-mail (verikora#48): every message is a template of `@krizaka/email` in Verikora's brand (never hand-written HTML), and
 * `@krizaka/mail` delivers it: who may be mailed, once per link, never to an address the provider reported, with a delivery log that
 * holds a hash of the recipient and never the address (ADR-033).
 */
export interface MailConfig {
  /** Anything but `prod`, unset included, mails the test addresses only (ADR-033, decision 8). */
  APP_ENVIRONMENT?: string;
  MAIL_PROVIDER?: string;
  MAIL_API_KEY?: string;
  MAIL_DOMAIN?: string;
  MAIL_API_URL: string;
  MAIL_FROM?: string;
}

/** The links Verikora mails: confirm an address, reset a password, confirm a changed address, and the owner-report link a manager sends (link, expiry and the manager's note only; never report content). */
export type AccountMail =
  | { kind: "confirmEmail"; to: string; locale: "en" | "fr"; url: string; hours: number }
  | { kind: "passwordReset"; to: string; locale: "en" | "fr"; url: string; minutes: number }
  | { kind: "emailChange"; to: string; locale: "en" | "fr"; url: string; hours: number }
  /** The administration's invitation to a closed sign-up (krizaka-internal#3230): the link opens the sign-up for this address; `days` is its lifetime. */
  | {
      kind: "signupInvitation";
      to: string;
      locale: "en" | "fr";
      url: string;
      days: number;
      pilot?: { credits: number };
    }
  | {
      kind: "reportLink";
      to: string;
      locale: "en" | "fr";
      url: string;
      senderName: string;
      expiresOn: string;
      message?: string;
    };

export type Mailer = (mail: AccountMail) => Promise<void>;

/** What a link mail of `@krizaka/auth` (a reset, a changed address) is, as Verikora sends it. A mail with no link cannot be sent: it was text only. */
export function fromAuthMail(mail: AccountsMail): AccountMail {
  const { link } = mail;
  if (!link) throw new Error("Mail has no link to send");
  switch (link.kind) {
    case "passwordReset":
      return { kind: "passwordReset", to: mail.to, locale: mail.locale, url: link.url, minutes: link.minutes ?? 30 };
    case "emailChange":
      return { kind: "emailChange", to: mail.to, locale: mail.locale, url: link.url, hours: link.hours ?? 24 };
    default:
      throw new Error("Mail has a link this app does not send");
  }
}

/** The sender of this deployment: the one it sets, else `<name> <no-reply@<domain>>`. */
export const senderOf = (e: MailConfig, name = PRODUCT_NAME): string =>
  e.MAIL_FROM ?? (e.MAIL_DOMAIN ? `${name} <no-reply@${e.MAIL_DOMAIN}>` : MAIL_DEFAULTS.from);

/** What an administrator sets: the reply address, the allowlist, the retention. */
export type AdminMailSettings = Pick<MailSettings, "replyTo" | "allowlist" | "retentionDays">;

const KEYS = ["mail.replyTo", "mail.allowlist", "mail.retentionDays"] as const;
const adminSettings = (): Promise<AdminMailSettings> =>
  readMailSettings((key) => {
    const known = KEYS.find((k) => k === key);
    return known && appSettings().get(known);
  });

/** The module's word for a deployment that mails everyone. */
const MAILS_EVERYONE = "production";

/** What `@krizaka/mail` reads as the environment. The deployment says it (`APP_ENVIRONMENT=prod`), never a setting: no click, and no other word, opens a test site to real addresses. */
function environmentOf({ APP_ENVIRONMENT: name }: MailConfig): string {
  if (name === "prod") return MAILS_EVERYONE;
  return !name || name === MAILS_EVERYONE ? MAIL_DEFAULTS.environment : name;
}

/** 403 when this deployment may not mail the address; the address is never in the message. */
const testOnly = () => refuse(403, "MAIL_TEST_ONLY", "This deployment mails its test addresses only");

/**
 * Refuses an address this deployment may not mail, for a route that writes before it mails: the refusal leaves nothing behind and is the
 * same whether the address has an account or not. The delivery itself is refused by `@krizaka/mail`.
 *
 * @throws HttpError 403 MAIL_TEST_ONLY
 */
export async function assertMayMail(e: MailConfig, to: string, settings = adminSettings): Promise<void> {
  if (e.APP_ENVIRONMENT === "prod") return;
  const { allowlist } = await settings();
  if (!allowlist.includes(normalizeAddress(to))) throw testOnly();
}

/**
 * One bare address, as a route takes it from a person. « <known@x.co> » or « a, <known@x.co> » is refused: the provider reads the address
 * in the brackets, while the suppression list and « this address is taken » compare the whole text.
 */
export const isOneAddress = (to: string): boolean => /^[^\s<>,;:()"]+$/.test(to.trim());

/** One key per intention: the same link is mailed once (a double click, a retry), a new link is a new intention. */
export const intentionOf = (mail: AccountMail): string =>
  mail.kind +
  ":" +
  crypto
    .createHash("sha256")
    .update(mail.to.toLowerCase() + "\n" + mail.url)
    .digest("hex")
    .slice(0, 32);

/** The pilot line of an invitation, in the invitee's language (the template takes a ready sentence, 120 characters at most). */
const ALLOWANCE: Record<"en" | "fr", (credits: number) => string> = {
  en: (credits) => `${credits} files included while we are in pilot`,
  fr: (credits) => `${credits} fichiers inclus pendant le pilote`,
};

/** The template of a link, in Verikora's brand: the name of the delivery log, and the rendered mail. */
function render(mail: AccountMail) {
  const brand = BRAND_ID;
  const options = { locale: mail.locale };
  switch (mail.kind) {
    case "confirmEmail":
      return renderEmail("confirmEmail", { brand, confirmUrl: mail.url, hours: mail.hours }, options);
    case "passwordReset":
      return renderEmail("passwordReset", { brand, resetUrl: mail.url, minutes: mail.minutes }, options);
    case "emailChange":
      return renderEmail("emailChange", { brand, confirmUrl: mail.url, hours: mail.hours }, options);
    case "signupInvitation":
      return renderEmail(
        "signupInvitation",
        {
          brand,
          inviteUrl: mail.url,
          days: mail.days,
          ...(mail.pilot ? { allowance: ALLOWANCE[mail.locale](mail.pilot.credits) } : {}),
        },
        options,
      );
    case "reportLink":
      return renderEmail(
        "shareLink",
        {
          brand,
          senderName: mail.senderName,
          shareUrl: mail.url,
          expiresOn: mail.expiresOn,
          ...(mail.message ? { message: mail.message } : {}),
        },
        options,
      );
  }
}

/** The name of a template in the delivery log, a lower-case token: `passwordReset` is `password-reset`. */
const TEMPLATE: Record<AccountMail["kind"], string> = {
  confirmEmail: "confirm-email",
  passwordReset: "password-reset",
  emailChange: "email-change",
  signupInvitation: "signup-invitation",
  reportLink: "report-link",
};

export interface MailerDeps {
  fetch?: FetchLike;
  store?: MailStore;
  clock?: Clock;
  /** What the administrator set, read at each mail. */
  settings?: () => Promise<AdminMailSettings>;
}

/**
 * Verikora never queues a mail: its links are secrets (the database keeps their hash only, ADR-007), and a queued mail would hold the link
 * in clear. A mail is delivered at once, so its failure is known to the one who asked.
 */
const noQueue = {
  append: () => Promise.reject(new Error("Verikora delivers its mails at once: a link is never written in a queue")),
};

/** What the log keeps of a refusal: « mailgun answered 500 », or the kind of error. Never the provider's own words: they can hold the address. */
function failureInLog(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const answered = /^\w+ answered \d{3}/.exec(error.message)?.[0];
  return answered ?? (error instanceof MailError ? error.code : error.name);
}

/** Another ask mails the same link at this moment: nothing to send, and not a failure for the one who asked. */
class AlreadyMailed extends Error {
  constructor() {
    super("the link is already being mailed");
    this.name = "AlreadyMailed";
  }
}

/**
 * The provider, made at the send: one without its key fails there, and that is logged as any other failure. The link is claimed just before
 * it leaves, not after (two simultaneous asks send one mail), and given back when the send fails, so it can be asked again.
 */
const claimingFirst = (provider: () => MailProvider, name: string, store: MailStore, clock: Clock): MailProvider => ({
  name,
  send: async (mail) => {
    if (!(await store.claimKey(mail.idempotencyKey, clock.now()))) throw new AlreadyMailed();
    try {
      return await provider().send(mail);
    } catch (error) {
      await store.releaseKey(mail.idempotencyKey);
      throw new Error(failureInLog(error), { cause: error });
    }
  },
});

/** `@krizaka/mail` for this deployment: the provider, its keys and the environment come from the deployment, the rest from the administrator. */
export function mailFor(e: MailConfig, deps: MailerDeps = {}): Mail {
  const fetcher: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  const clock = deps.clock ?? systemClock;
  const store = deps.store ?? mailStore;
  return createMail({
    clock,
    outbox: noQueue,
    store,
    settings: async () => ({
      ...MAIL_DEFAULTS,
      ...(await (deps.settings ?? adminSettings)()),
      provider: "mailgun",
      from: senderOf(e, await currentProductName()),
      environment: environmentOf(e),
    }),
    // A provider without its key throws: a reset mail never vanishes in silence.
    provider: (s) =>
      claimingFirst(
        () =>
          providerFor(
            s.provider,
            { apiKey: e.MAIL_API_KEY, domain: e.MAIL_DOMAIN, apiUrl: e.MAIL_API_URL },
            fetcher,
            () => undefined,
          ),
        s.provider,
        store,
        clock,
      ),
  });
}

/**
 * The mailer of this deployment. A delivery that fails throws — sign-up must not pretend a mail left; an address on the suppression
 * list, or a link already mailed, is not an error: nothing is sent and the answer is the same (no disclosure).
 */
export const mailerFor = (e: MailConfig, deps: MailerDeps = {}): Mailer => {
  const delivery = mailFor(e, deps);
  return async (mail) => {
    if (!isOneAddress(mail.to)) throw refuse(400, "BAD_REQUEST", "Not an e-mail address");
    const { subject, text, html, category } = await render(mail);
    const idempotencyKey = intentionOf(mail);
    const payload = {
      to: normalizeAddress(mail.to),
      subject,
      text,
      html,
      category,
      template: TEMPLATE[mail.kind],
      locale: mail.locale,
      idempotencyKey,
    };
    const status = await delivery.deliver({ id: idempotencyKey, payload }).catch((error: unknown) => {
      if (error instanceof AlreadyMailed) return DELIVERY_STATUS.duplicate;
      throw new Error(`Mail provider failed (${failureInLog(error)})`);
    });
    if (status === DELIVERY_STATUS.notAllowlisted) throw testOnly();
  };
};
