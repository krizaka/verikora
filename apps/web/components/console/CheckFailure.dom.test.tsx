// @vitest-environment jsdom
import { KrizakaQueryProvider } from "@krizaka/query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n-client";
import en from "@/messages/console/en.json";
import fr from "@/messages/console/fr.json";

import { CheckFailure } from "./CheckFailure";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MESSAGES = { en, fr } as const;
const doc = { id: "d1", mimeType: "application/pdf", hasText: true };

let root: Root | null = null;
let host: HTMLElement;
const sent: Record<string, unknown>[] = [];

const mount = async (locale: keyof typeof MESSAGES, inputs: Record<string, string>) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: { body?: string }) => {
      sent.push(JSON.parse(init?.body ?? "{}"));
      return new Response("{}", { status: 202, headers: { "content-type": "application/json" } });
    }),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const failed = { studio: "compliance-check", inputs, error: "UPSTREAM_TIMEOUT" };
  await act(async () => {
    root!.render(
      <I18nProvider locale={locale} messages={{ console: MESSAGES[locale].console } as never}>
        <KrizakaQueryProvider>
          <CheckFailure doc={doc as never} failed={failed as never} />
        </KrizakaQueryProvider>
      </I18nProvider>,
    );
  });
};
const retryButton = () => host.querySelector("button");

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  sent.length = 0;
  vi.unstubAllGlobals();
});

describe("« Try again » runs the failed check under its own law (krizaka-internal#8163)", () => {
  it.each(["QC", "FR", "BE-WAL"])("sends the law the failed check holds (%s)", async (jurisdiction) => {
    await mount("fr", { jurisdiction });
    await act(async () => retryButton()!.click());
    expect(sent).toEqual([expect.objectContaining({ studio: "compliance-check", jurisdiction })]);
  });

  it("dates the retry on the day of the click, not the day the card was drawn", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T15:00:00Z"));
    await mount("fr", { jurisdiction: "QC" });
    vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
    await act(async () => retryButton()!.click());
    vi.useRealTimers();
    expect(sent).toEqual([expect.objectContaining({ asOf: "2026-12-28" })]);
  });

  it.each(["en", "fr"] as const)("says why it cannot start when the check holds no law (%s)", async (locale) => {
    await mount(locale, {});
    expect(retryButton()).toBeNull();
    expect(host.textContent).toContain(MESSAGES[locale].console.checkFailure.lawNotKept);
    expect(host.querySelector("a")?.textContent).toBe(MESSAGES[locale].console.checkFailure.chooseFile);
    expect(sent).toEqual([]);
  });
});
