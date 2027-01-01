// @vitest-environment jsdom
import { KrizakaQueryProvider } from "@krizaka/query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n-client";
import fr from "@/messages/fr.json";

import { OpenAccountForm } from "./OpenAccountForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The form's controls observe their size; jsdom has no ResizeObserver.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const PASSWORD = "correct horse battery staple";
const words = fr.console;
let root: Root;
let host: HTMLElement;
const sent: { url: string; body: unknown }[] = [];
let answer: () => Response;

const mount = (link: Parameters<typeof OpenAccountForm>[0]["link"]) =>
  act(async () =>
    root.render(
      <I18nProvider locale="fr" messages={{ console: words } as never}>
        <KrizakaQueryProvider>
          <OpenAccountForm link={link} />
        </KrizakaQueryProvider>
      </I18nProvider>,
    ),
  );
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (element: HTMLElement) => act(async () => element.click());
const submit = () => press(host.querySelector<HTMLButtonElement>('button[type="submit"]')!);
/** What a person does on the page: a password, the two consents, the button. */
async function fillAndSend() {
  await type(host.querySelector<HTMLInputElement>('input[type="password"]')!, PASSWORD);
  for (const box of host.querySelectorAll<HTMLElement>(
    '[role="checkbox"], input[type="checkbox"]:not([aria-hidden])',
  )) {
    await press(box);
  }
  await submit();
}

beforeEach(() => {
  sent.length = 0;
  answer = () => Response.json({ ok: true });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(new URL(String(input), "http://localhost"), init);
    sent.push({ url: new URL(request.url).pathname, body: await request.json() });
    return answer();
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("opening an account from a mailed link (krizaka-internal#8774)", () => {
  const consents = { password: PASSWORD, locale: "fr", acceptTerms: true, acceptPrivacy: true };

  it("a sign-up's link opens the account with its token", async () => {
    await mount({ token: "yv1.link" });
    await fillAndSend();
    await vi.waitFor(() => expect(host.textContent).toContain(words.signUp.readyTitle));
    expect(sent).toEqual([{ url: "/api/auth/verify-email", body: { ...consents, token: "yv1.link" } }]);
    expect(host.querySelector("a")!.getAttribute("href")).toBe("/fr/sign-in?verified=1");
  });

  it("an invitation opens the account of its address", async () => {
    await mount({ token: "yi1.invite", email: "gestion@exemple.test" });
    await fillAndSend();
    await vi.waitFor(() => expect(host.textContent).toContain(words.signUp.readyTitle));
    expect(sent).toEqual([
      { url: "/api/auth/sign-up", body: { ...consents, email: "gestion@exemple.test", invite: "yi1.invite" } },
    ]);
  });

  it("without the two consents nothing is sent", async () => {
    await mount({ token: "yv1.link" });
    await type(host.querySelector<HTMLInputElement>('input[type="password"]')!, PASSWORD);
    await submit();
    await vi.waitFor(() => expect(host.querySelectorAll('[role="checkbox"][aria-invalid="true"]')).toHaveLength(2));
    expect(sent).toEqual([]);
  });

  it("a link that opens nothing says so, and the form stays", async () => {
    answer = () => Response.json({ error: "no", code: "VERIFY_INVALID" }, { status: 400 });
    await mount({ token: "yv1.link" });
    await fillAndSend();
    await vi.waitFor(() => expect(host.textContent).toContain(words.errors.VERIFY_INVALID));
    expect(host.querySelector('input[type="password"]')).not.toBeNull();
  });
});
