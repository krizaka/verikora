import { memoryIdempotency, memoryLog, memorySuppression } from "@krizaka/email";
import { describe, expect, it } from "vitest";

import { type AccountMail, fromAuthMail, intentionOf, type MailConfig, mailEnvOf, mailerFor } from "../mailer";

/** Verikora's mail (verikora#48): templates of @krizaka/email in Verikora's brand, through the MAIL_* provider, once per link, never to a reported address. */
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
    sent.push({ url, form: new URLSearchParams(String(init.body)) });
    return new Response(JSON.stringify({ id: "<id@mg>" }), { status });
  }) as unknown as typeof fetch;
  return { sent, fetcher };
}
const world = (status = 200) => {
  const { sent, fetcher } = provider(status);
  const log = memoryLog();
  const suppression = memorySuppression();
  const idempotency = memoryIdempotency();
  return {
    sent,
    log,
    suppression,
    idempotency,
    mail: mailerFor(CONFIG, { fetch: fetcher, log, suppression, idempotency }),
  };
};

describe("the sender", () => {
  it("defaults to Verikora at the sending domain, and keeps the one the deployment sets", () => {
    expect(mailEnvOf(CONFIG).MAIL_FROM).toBe("Verikora <no-reply@mg.example.test>");
    expect(mailEnvOf({ ...CONFIG, MAIL_FROM: "Verikora <bonjour@verikora.com>" }).MAIL_FROM).toBe(
      "Verikora <bonjour@verikora.com>",
    );
    expect(mailEnvOf({ MAIL_API_URL: "https://x.test" }).MAIL_FROM).toBeUndefined();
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
    const { sent, suppression, mail } = world();
    await suppression.add("eric@example.test", "bounce");
    await expect(mail(confirm)).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it("throws when the provider fails — sign-up must not pretend a mail left — and lets the link be mailed again", async () => {
    const { sent, idempotency, mail } = world(500);
    await expect(mail(confirm)).rejects.toThrow(/Mail provider failed/);
    expect(await idempotency.claim(intentionOf(confirm))).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("keeps a delivery log that holds a hash of the recipient, never the address", async () => {
    const { log, mail } = world();
    await mail(confirm);
    expect(log.entries).toHaveLength(1);
    expect(JSON.stringify(log.entries)).not.toMatch(/example\.test/);
    expect(log.entries[0]).toMatchObject({ status: "sent", locale: "fr" });
  });

  it("fails closed when the provider is not configured", async () => {
    const mail = mailerFor(
      { MAIL_API_URL: "https://x.test" },
      {
        fetch: provider().fetcher,
        log: memoryLog(),
        suppression: memorySuppression(),
        idempotency: memoryIdempotency(),
      },
    );
    await expect(mail(confirm)).rejects.toThrow();
  });
});

describe("a deployment that is not production (ADR-033, decision 8)", () => {
  const dev = (environment: string | undefined, testAddresses = "test@krizaka.com, Eric@Example.test") => {
    const { sent, fetcher } = provider();
    const log = memoryLog();
    const ports = { log, suppression: memorySuppression(), idempotency: memoryIdempotency() };
    const config = { ...CONFIG, APP_ENVIRONMENT: environment };
    return { sent, mail: mailerFor(config, { fetch: fetcher, ...ports, testAddresses: async () => testAddresses }) };
  };

  it.each(["dev", undefined, "staging"])(
    "%s: a person who is not a test address is refused, and nothing leaves",
    async (environment) => {
      const { sent, mail } = dev(environment);
      await expect(mail(change)).rejects.toMatchObject({ status: 403, body: { code: "MAIL_TEST_ONLY" } });
      await expect(mail(change)).rejects.not.toThrow(/example/);
      expect(sent).toHaveLength(0);
    },
  );

  it("mails a test address, whatever its case, under a name that says test", async () => {
    const { sent, mail } = dev("dev");
    await mail(confirm);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.form.get("from")).toBe("Verikora test <no-reply@mg.example.test>");
  });

  it("an empty list mails nobody", async () => {
    const { sent, mail } = dev("dev", " , ");
    await expect(mail(confirm)).rejects.toMatchObject({ body: { code: "MAIL_TEST_ONLY" } });
    expect(sent).toHaveLength(0);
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
