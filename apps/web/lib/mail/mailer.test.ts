import { hashAddress, memoryMailStore } from "@krizaka/mail";
import { describe, expect, it } from "vitest";

import {
  type AccountMail,
  type AdminMailSettings,
  fromAuthMail,
  intentionOf,
  type MailConfig,
  mailerFor,
  senderOf,
} from "../mailer";
import { SETTINGS } from "../settings/registry";

/** Verikora's mail (verikora#48): templates of @krizaka/email in Verikora's brand, delivered by @krizaka/mail, once per link, never to a reported address. */
const CONFIG: MailConfig = {
  APP_ENVIRONMENT: "prod",
  MAIL_PROVIDER: "mailgun",
  MAIL_API_KEY: "test-key",
  MAIL_DOMAIN: "mg.example.test",
  MAIL_API_URL: "https://api.mail.example.test",
};
const confirm: AccountMail = {
  kind: "confirmEmail",
  to: "Eric@Example.test",
  locale: "fr",
  url: "https://www.verikora.com/fr/verify-email?token=yv1.abc",
  hours: 24,
};
const reset: AccountMail = {
  kind: "passwordReset",
  to: "eric@example.test",
  locale: "en",
  url: "https://www.verikora.com/en/reset-password?token=ye1.abc",
  minutes: 45,
};
const change: AccountMail = {
  kind: "emailChange",
  to: "new@example.test",
  locale: "fr",
  url: "https://www.verikora.com/fr/confirm-email?token=ye1.def",
  hours: 24,
};

function provider(status = 200) {
  const sent: { url: string; form: URLSearchParams }[] = [];
  const fetcher = (async (url: string, init: { body: unknown }) => {
    const form = new URLSearchParams(String(init.body));
    sent.push({ url, form });
    // A refusal repeats the address, as a provider may.
    const answer = status === 200 ? { id: "<id@mg>" } : { message: `cannot mail ${form.get("to")}` };
    return new Response(JSON.stringify(answer), { status });
  }) as unknown as typeof fetch;
  return { sent, fetcher };
}
const admin =
  (allowlist: string[] = []) =>
  async (): Promise<AdminMailSettings> => ({ replyTo: "", allowlist, retentionDays: 90 });
const clock = { now: () => new Date("2027-01-01T12:00:00Z") };
const world = (status = 200, config: MailConfig = CONFIG, allowlist: string[] = []) => {
  const { sent, fetcher } = provider(status);
  const store = memoryMailStore();
  return { sent, store, mail: mailerFor(config, { fetch: fetcher, store, clock, settings: admin(allowlist) }) };
};

describe("the sender", () => {
  it("defaults to Verikora at the sending domain, and keeps the one the deployment sets", () => {
    expect(senderOf(CONFIG)).toBe("Verikora <no-reply@mg.example.test>");
    expect(senderOf({ ...CONFIG, MAIL_FROM: "Verikora <bonjour@verikora.com>" })).toBe(
      "Verikora <bonjour@verikora.com>",
    );
  });
});

describe("sending the three links", () => {
  // The subject names the product: `@krizaka/email` writes the commercial name (« Verikora »).
  it.each([
    [confirm, /Confirmez votre adresse Verikora/, "verify-email?token=yv1.abc"],
    [reset, /Reset your Verikora password/, "reset-password?token=ye1.abc"],
    [change, /Confirmez votre nouvelle adresse Verikora/, "confirm-email?token=ye1.def"],
  ])("%#: a branded e-mail with its link, to the address, from Verikora", async (mail, subject, link) => {
    const { sent, mail: send } = world();
    await send(mail);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://api.mail.example.test/v3/mg.example.test/messages");
    const form = sent[0]!.form;
    expect(form.get("to")).toBe(mail.to.toLowerCase());
    expect(form.get("from")).toBe("Verikora <no-reply@mg.example.test>");
    expect(form.get("subject")).toMatch(subject);
    expect(form.get("text")).toContain(link);
    expect(form.get("html")).toContain(link.replaceAll("&", "&amp;"));
    // House of Brands: it wears Verikora and names no other product.
    expect((form.get("html") ?? "") + (form.get("text") ?? "")).not.toMatch(/Sovkora|Folioviv/);
  });

  it("mails one link once: the same link again sends nothing, a new link is a new intention", async () => {
    const { sent, mail } = world();
    await mail(confirm);
    await mail(confirm);
    expect(sent).toHaveLength(1);
    await mail({ ...confirm, url: `${confirm.url}2` });
    expect(sent).toHaveLength(2);
    expect(intentionOf(confirm)).toBe(intentionOf({ ...confirm, to: "eric@example.test" }));
    expect(intentionOf(confirm)).not.toBe(intentionOf(reset));
  });

  it("never mails an address the provider reported, and says nothing of it (no disclosure)", async () => {
    const { sent, store, mail } = world();
    await store.suppress(hashAddress("eric@example.test"), "bounce", clock.now());
    await expect(mail(confirm)).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it("throws when the provider fails — sign-up must not pretend a mail left — and lets the link be mailed again", async () => {
    const { sent, store, mail } = world(500);
    await expect(mail(confirm)).rejects.toThrow(/Mail provider failed/);
    await expect(mail(confirm)).rejects.not.toThrow(/example/);
    expect(await store.hasKey(intentionOf(confirm))).toBe(false);
    expect(sent).toHaveLength(2);
    const log = await store.recent(10);
    expect(log[0]).toMatchObject({ status: "failed", to: hashAddress(confirm.to) });
    expect(log[0]!.detail).toBe("mailgun answered 500");
    expect(JSON.stringify(log)).not.toMatch(/example\.test/);
  });

  it("every account mail is delivered by the module, and logged with a hash", async () => {
    const kinds = [
      [confirm, "confirm-email"],
      [reset, "password-reset"],
      [change, "email-change"],
      [{ ...change, kind: "signupInvitation", days: 7 }, "signup-invitation"],
      [{ ...change, kind: "reportLink", senderName: "Eric", expiresOn: "2027-02-01" }, "report-link"],
    ] as [AccountMail, string][];
    for (const [one, template] of kinds) {
      const { store, mail } = world();
      await mail(one);
      const log = await store.recent(10);
      expect(log, template).toHaveLength(1);
      expect(log[0]).toMatchObject({ status: "sent", template, locale: one.locale, to: hashAddress(one.to) });
      expect(JSON.stringify(log)).not.toMatch(/example\.test|token=/);
    }
  });

  it.each(["<eric@example.test>", "a, <eric@example.test>", "Eric <eric@example.test>", "a@b.test;eric@example.test"])(
    "refuses %s: the suppression list and the provider would read two addresses",
    async (to) => {
      const { sent, store, mail } = world();
      await store.suppress(hashAddress("eric@example.test"), "complaint", clock.now());
      await expect(mail({ ...confirm, to })).rejects.toMatchObject({ status: 400 });
      expect(sent).toHaveLength(0);
    },
  );

  it("two simultaneous asks of one link send one mail", async () => {
    const { sent, mail } = world();
    await Promise.all([mail(confirm), mail(confirm)]);
    expect(sent).toHaveLength(1);
  });

  it("keeps none of the provider's words, even when a long answer cuts the address", async () => {
    const to = `${"abcdefghij".repeat(5)}@example.test`;
    const store = memoryMailStore();
    const fetcher = (async () => new Response("x".repeat(175) + to, { status: 400 })) as unknown as typeof fetch;
    const mail = mailerFor(CONFIG, { fetch: fetcher, store, clock, settings: admin() });
    await expect(mail({ ...confirm, to })).rejects.toThrow("Mail provider failed");
    expect(JSON.stringify(await store.recent(1))).not.toContain("abcdefghij");
  });

  it("fails closed when the provider has no key", async () => {
    const { sent, store, mail } = world(200, { APP_ENVIRONMENT: "prod", MAIL_API_URL: "https://x.test" });
    await expect(mail(confirm)).rejects.toThrow(/Mail provider failed/);
    expect(sent).toHaveLength(0);
    expect((await store.recent(1))[0]).toMatchObject({ status: "failed" });
    expect(await store.hasKey(intentionOf(confirm))).toBe(false);
  });
});

describe("a deployment that is not production (ADR-033, decision 8)", () => {
  const LIST = ["test@krizaka.com", "eric@example.test"];
  const at = (environment: string | undefined, allowlist = LIST) =>
    world(200, { ...CONFIG, APP_ENVIRONMENT: environment }, allowlist);

  it("off production the subject says test and only the allowlist is mailed", async () => {
    for (const environment of ["dev", undefined, "staging"]) {
      const { sent, mail } = at(environment);
      await expect(mail(change)).rejects.toMatchObject({ status: 403, body: { code: "MAIL_TEST_ONLY" } });
      await expect(mail(change)).rejects.not.toThrow(/example/);
      const two = { ...change, to: "new@example.test, x <eric@example.test>" };
      await expect(mail(two)).rejects.toMatchObject({ status: 400 });
      expect(sent).toHaveLength(0);
      await mail(confirm);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.form.get("subject")).toMatch(new RegExp(`^\\[test ${environment ?? "dev"}\\] Confirmez`));
    }
  });

  it("« production » is not a word a deployment can slip in: only `prod` mails everyone", async () => {
    const { sent, mail } = at("production");
    await expect(mail(change)).rejects.toMatchObject({ status: 403 });
    expect(sent).toHaveLength(0);
  });

  it("an empty list mails nobody", async () => {
    const { sent, mail } = at("dev", []);
    await expect(mail(confirm)).rejects.toMatchObject({ body: { code: "MAIL_TEST_ONLY" } });
    expect(sent).toHaveLength(0);
  });
});

describe("what an administrator sets", () => {
  it("the reply address is empty or one address, and the list keeps its 500 characters", () => {
    const { schema } = SETTINGS["mail.replyTo"];
    for (const good of ["", "bonjour@verikora.com"]) expect(schema.safeParse(good).success, good).toBe(true);
    for (const bad of ["not an address", "<a@b.test>", "a@b.test, c@d.test"])
      expect(schema.safeParse(bad).success, bad).toBe(false);
    expect(SETTINGS["mail.allowlist"].schema.safeParse("a".repeat(500)).success).toBe(true);
    expect(SETTINGS["mail.allowlist"].schema.safeParse("a".repeat(501)).success).toBe(false);
  });
});

describe("the links of @krizaka/auth", () => {
  const base = { to: "eric@example.test", locale: "fr" as const, subject: "s", text: "t" };

  it("become the same mails: a reset with its lifetime in minutes, a changed address with its hours", () => {
    expect(fromAuthMail({ ...base, link: { kind: "passwordReset", url: "https://u/r", minutes: 45 } })).toEqual({
      kind: "passwordReset",
      to: base.to,
      locale: "fr",
      url: "https://u/r",
      minutes: 45,
    });
    expect(fromAuthMail({ ...base, link: { kind: "emailChange", url: "https://u/c", hours: 24 } })).toEqual({
      kind: "emailChange",
      to: base.to,
      locale: "fr",
      url: "https://u/c",
      hours: 24,
    });
  });

  it("refuse a mail that is only text: there is no hand-written mail left", () => {
    expect(() => fromAuthMail(base)).toThrow("no link");
  });
});

describe("the owner-report link (verikora#130)", () => {
  const link: AccountMail = {
    kind: "reportLink",
    to: "owner@example.test",
    locale: "fr",
    url: "https://www.verikora.com/fr/rapport/sc1.abc",
    senderName: "Eric",
    expiresOn: "2026-11-03",
    message: "Bonjour",
  };

  it("is the shareLink template in the owner's language: the link, the expiry and the note, nothing of the report", async () => {
    const w = world();
    await w.mail(link);
    const text = w.sent[0]!.form.get("text") ?? "";
    const html = w.sent[0]!.form.get("html") ?? "";
    expect(w.sent[0]!.form.get("to")).toBe("owner@example.test");
    expect(html).toContain("/fr/rapport/sc1.abc");
    expect(text + html).toContain("Bonjour");
    expect(text + html).toContain("Eric");
    expect(text + html).not.toMatch(/empreinte|sha-?256|constat|hash|finding/i);
  });

  it("is sent once per link", async () => {
    const w = world();
    await w.mail(link);
    await w.mail(link);
    expect(w.sent).toHaveLength(1);
  });
});

describe("the invitation (krizaka-internal#3269)", () => {
  const invite = (locale: "en" | "fr", pilot?: { credits: number }): AccountMail => ({
    kind: "signupInvitation",
    to: "manager@example.test",
    locale,
    url: "https://www.verikora.com/" + locale + "/sign-up?invite=yi1.abc",
    days: 7,
    ...(pilot ? { pilot } : {}),
  });

  it("says « invited », not « confirm your address »: subject, button, lifetime in days (FR)", async () => {
    const w = world();
    await w.mail(invite("fr"));
    const form = w.sent[0]!.form;
    expect(form.get("subject")).toMatch(/Verikora\s*:\s*vous êtes invité/);
    const body = (form.get("text") ?? "") + (form.get("html") ?? "");
    expect(body).toContain("Créer mon compte");
    expect(body).toContain("sign-up?invite=yi1.abc");
    expect(body).toMatch(/7\s*jours/);
    expect(body).not.toMatch(/168/);
    expect(body).not.toMatch(/Confirmez votre adresse/);
  });

  it("says it in English, with the pilot line only when the invitation carries a pilot", async () => {
    const w = world();
    await w.mail(invite("en", { credits: 10 }));
    const form = w.sent[0]!.form;
    expect(form.get("subject")).toMatch(/Verikora\s*: you are invited/);
    const body = (form.get("text") ?? "") + (form.get("html") ?? "");
    expect(body).toContain("Create my account");
    expect(body).toMatch(/7\s*days/);
    expect(body).toContain("10 files");
    const plain = world();
    await plain.mail(invite("en"));
    expect((plain.sent[0]!.form.get("text") ?? "") + (plain.sent[0]!.form.get("html") ?? "")).not.toContain("10 files");
  });
});
