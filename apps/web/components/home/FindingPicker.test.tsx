// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { homeReading } from "@/lib/public-home";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import { PublicHome } from "./PublicHome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** jsdom measures nothing: the tabs' sliding line only needs the observer to exist. */
class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let root: Root | undefined;
const mount = async (locale: "fr" | "en") => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host);
    root.render(<PublicHome locale={locale} />);
  });
  return host;
};
const panel = (host: HTMLElement) => host.querySelector('[role="tabpanel"][data-state="active"]');
const pick = async (host: HTMLElement, title: string) => {
  const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes(title));
  await act(async () => tab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
};

describe("the example: one reading, its findings", () => {
  beforeAll(() => vi.stubGlobal("ResizeObserver", NoResize));
  afterEach(async () => {
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
  });

  it("picking a finding shows its given and its received", async () => {
    const host = await mount("fr");
    const { findings, hero } = homeReading("fr");
    const [first] = findings;
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(findings.length);
    // The missing items come first: nothing can be quoted, and the page says so.
    expect(panel(host)?.textContent).toContain(first?.explanation);
    expect(panel(host)?.textContent).toContain(first?.reference);
    expect(panel(host)?.textContent).toContain("Aucun passage à citer");
    expect(panel(host)?.querySelector("mark")).toBeNull();

    await pick(host, hero.title);
    expect(panel(host)?.querySelector("mark")?.textContent).toBe(hero.quote);
    expect(panel(host)?.textContent).toContain(hero.explanation);
    expect(panel(host)?.textContent).toContain(hero.reference);
    expect(panel(host)?.textContent).not.toContain(fr.publicHome.pair.absent);
  });

  it("a French explanation is marked as French on the English page", async () => {
    const host = await mount("en");
    const [first] = homeReading("en").findings;
    const explanation = [...(panel(host)?.querySelectorAll("p") ?? [])].find(
      (p) => p.textContent === first?.explanation,
    );
    expect(explanation?.getAttribute("lang")).toBe("fr");
    expect(panel(host)?.textContent).toContain(en.publicHome.pair.languageNote);
  });
});
