import { beforeEach, expect, it, vi } from "vitest";

const KNOWN = "known.persona@example.test";
const state = vi.hoisted(() => ({
  later: [] as (() => Promise<void>)[],
  mailer: vi.fn<(mail: { kind: string; to: string; url: string }) => Promise<void>>(),
}));

vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => void state.later.push(work) }));
vi.mock("@krizaka/auth", async (original) => ({
  ...(await original<typeof import("@krizaka/auth")>()),
  // The package's service, without its tables: it mails a link to an address it knows, and nothing to another.
  postgresAccounts: ({ mail }: { mail: (mail: unknown) => Promise<void> }) => ({
    requestPasswordReset: async (to: string) => {
      if (to === KNOWN) {
        await mail({
          to,
          locale: "fr",
          link: { kind: "passwordReset", url: "https://app.example.test/reset?t=secret" },
        });
      }
    },
  }),
}));
vi.mock("@/lib/mailer", async (original) => ({
  ...(await original<typeof import("@/lib/mailer")>()),
  mailerFor: () => state.mailer,
}));
vi.mock("@/lib/db", () => ({
  query: async (sql: string, values: unknown[]) =>
    sql.includes("email_verified_at") && !sql.startsWith("INSERT INTO email")
      ? [{ id: "a1", email_verified_at: values[0] === KNOWN ? new Date() : null }]
      : [],
  transaction: vi.fn(),
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  sessionSecret: () => "a secret of this test",
  env: () => ({
    APP_PUBLIC_URL: "https://app.example.test",
    MAIL_PROVIDER: "mailgun",
    MAIL_API_KEY: "test",
    MAIL_DOMAIN: "example.test",
  }),
}));
vi.mock("@/lib/limits", async (original) => ({
  ...(await original<typeof import("@/lib/limits")>()),
  limit: async () => undefined,
}));
vi.mock("@/lib/audit", async (original) => ({
  ...(await original<typeof import("@/lib/audit")>()),
  audit: async () => undefined,
}));
vi.mock("@/lib/settings/guards", async (original) => ({
  ...(await original<typeof import("@/lib/settings/guards")>()),
  assertOpen: async () => undefined,
}));
vi.mock("@/lib/settings/signup", () => ({ signupOpenNow: async () => true }));
vi.mock("@/lib/password-reset", async (original) => ({
  ...(await original<typeof import("@/lib/password-reset")>()),
  resetLinkMinutes: async () => 30,
}));

import { POST as forgotPassword } from "./forgot-password/route";
import { POST as signUp } from "./sign-up/route";

const sent = (path: string, body: object) =>
  new Request(`https://app.example.test/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://app.example.test" },
    body: JSON.stringify(body),
  });
const signingUp = (email: string) => signUp(sent("sign-up", { email, locale: "fr" }));
const forgetting = (email: string) => forgotPassword(sent("forgot-password", { email }));
const answer = async (response: Response) => ({ status: response.status, body: await response.json() });

beforeEach(() => {
  state.later.length = 0;
  state.mailer.mockReset();
});

it("the sign-up answers before the mail leaves", async () => {
  state.mailer.mockReturnValue(new Promise(() => {}));
  expect((await signingUp("new.persona@example.test")).status).toBe(202);
  expect(state.mailer).not.toHaveBeenCalled();
  expect(state.later).toHaveLength(1);
  void state.later[0]!();
  expect(state.mailer).toHaveBeenCalledWith(expect.objectContaining({ kind: "confirmEmail" }));
});

it("a mail that fails after the answer is logged by its kind only", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.mailer.mockRejectedValue(new Error(`refused for ${KNOWN}`));
  expect((await forgetting(KNOWN)).status).toBe(202);
  await state.later[0]!();
  const said = log.mock.calls.flat().join(" ");
  log.mockRestore();
  expect(said).toContain("passwordReset");
  expect(said).not.toContain(KNOWN);
  expect(said).not.toContain("secret");
});

it("an address without an account gets the same answer", async () => {
  state.mailer.mockRejectedValue(new Error("the provider is down"));
  expect(await answer(await forgetting("nobody@example.test"))).toEqual(await answer(await forgetting(KNOWN)));
  expect(await answer(await signingUp("new.persona@example.test"))).toEqual(await answer(await signingUp(KNOWN)));
});
