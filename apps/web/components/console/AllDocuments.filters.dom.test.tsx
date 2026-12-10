// @vitest-environment jsdom
import { KrizakaQueryProvider } from "@krizaka/query";
import type { DocumentSummary } from "@verikora/core";
import axe from "axe-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n-client";
import en from "@/messages/en.json";

import { AllDocuments } from "./AllDocuments";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace() {}, refresh() {} }),
  usePathname: () => "/en/app/documents",
  useSearchParams: () => new URLSearchParams(""),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PATH = "/en/app/documents";
const URGENT = { id: "t1", name: "Urgent", color: "red" as const };
const DOC: DocumentSummary = {
  id: "d1",
  title: "Lease 1",
  filename: "lease-1.pdf",
  mimeType: "application/pdf" as const,
  kind: "lease" as const,
  sizeBytes: 1000,
  pages: 1,
  hasText: true,
  status: "attention" as const,
  createdAt: "2026-10-20T12:00:00.000Z",
};

let root: Root | null = null;
let host: HTMLElement;
const mount = async (props: Partial<React.ComponentProps<typeof AllDocuments>>) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <I18nProvider locale="en" messages={{ console: en.console } as never}>
        <KrizakaQueryProvider>
          <AllDocuments documents={[DOC]} bookmarks={[URGENT]} selected={[]} path={PATH} {...props} />
        </KrizakaQueryProvider>
      </I18nProvider>,
    );
  });
};
const press = async (el: Element | null | undefined) => {
  await act(async () => {
    (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.includes(name));
const open = async (el: Element | undefined) => {
  await act(async () => {
    el?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  });
};

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  push.mockClear();
});

describe("« Tous les documents »: the result filter lives in the address (?state=to_review)", () => {
  it("shows the filter in force as a chip; removing it clears ?state and keeps the tags", async () => {
    await mount({ selected: ["t1"], state: "to_review" });
    await press(button("Remove Result: To review"));
    expect(push).toHaveBeenCalledWith(`${PATH}?tags=t1`, { scroll: false });
  });
  it("sets the filter from the menu, keeping the tags", async () => {
    await mount({ selected: ["t1"] });
    await open(button(en.console.organisation.filterResult));
    const option = [...document.querySelectorAll('[role="menuitemcheckbox"], [role="option"]')].find((o) =>
      o.textContent?.includes(en.console.organisation.resultToReview),
    );
    await press(option);
    expect(push).toHaveBeenCalledWith(`${PATH}?tags=t1&state=to_review`, { scroll: false });
  });
  it("« Clear the filter » drops the tags and the result together", async () => {
    await mount({ selected: ["t1"], state: "to_review" });
    await press(button(en.console.organisation.clearTags));
    expect(push).toHaveBeenCalledWith(PATH, { scroll: false });
  });
  it("announces the count from the bar when no table is under it", async () => {
    await mount({ documents: [], selected: ["t1"], state: "to_review" });
    const announced = [...host.querySelectorAll('[aria-live="polite"]')].map((n) => n.textContent);
    expect(announced).toContain("0 files");
    expect(announced.filter((t) => t)).toHaveLength(1);
  });
  it("is axe clean with the filter on, and announces the count in one polite region", async () => {
    await mount({ selected: ["t1"], state: "to_review", bookmarksByDocument: { d1: [URGENT] } });
    const announced = [...host.querySelectorAll('[aria-live="polite"]')].filter((n) =>
      /\b1\b/.test(n.textContent ?? ""),
    );
    expect(announced.map((n) => n.textContent)).toEqual(["1 documents"]);
    const { violations } = await axe.run(host, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
});
