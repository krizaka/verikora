// @vitest-environment jsdom
// The four motions of the console say what just changed, once (krizaka-internal#8351): the row whose stage moved on, the report that
// arrived, the passage a finding opened, the document's name from its row to its title. The movement itself is Krizaka UI's motion.css.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { KrizakaQueryProvider } from "@krizaka/query";
import { type DocumentSummary, documentView } from "@verikora/core";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CheckRow, CheckStage } from "@/lib/check-queue";
import { I18nProvider } from "@/lib/i18n-client";
import fr from "@/messages/fr.json";

import { CheckQueue } from "./CheckView";
import { DocumentLoading } from "./DocumentLoading";
import { DocumentTable } from "./DocumentTable";
import { DocumentView } from "./DocumentView";
import { TICK_MS } from "./report-arrival";
import { SegmentLoading } from "./SegmentStates";

const nav = vi.hoisted(() => ({ search: "", id: "d1" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  usePathname: () => "/fr/app",
  useSearchParams: () => new URLSearchParams(nav.search),
  useParams: () => ({ locale: "fr", id: nav.id }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
/** The person's system asks for less movement, or not. */
const reducedMotion = (reduce: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  }));

beforeEach(() => {
  reducedMotion(false);
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  nav.search = "";
  nav.id = "d1";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (node: ReactNode) =>
  act(async () =>
    root.render(
      <I18nProvider locale="fr" messages={{ console: fr.console } as never}>
        <KrizakaQueryProvider>{node}</KrizakaQueryProvider>
      </I18nProvider>,
    ),
  );
const marked = (within: ParentNode = host) => [...within.querySelectorAll("[data-kz-arrive]")];

describe("the check queue: the row whose stage changed is marked, once", () => {
  const row = (id: string, stage: CheckStage): CheckRow => ({ id, filename: `${id}.pdf`, stage, refused: null });
  const queue = (...rows: CheckRow[]) => show(<CheckQueue rows={rows} onPick={() => {}} questions={false} />);
  const rowsMarked = () =>
    [...host.querySelectorAll("li")].filter((li) => marked(li).length > 0).map((li) => li.textContent);

  it("marks nothing on first load, nor a row that has just landed", async () => {
    await queue(row("a", "reading"), row("b", "started"));
    expect(rowsMarked()).toEqual([]);
    await queue(row("a", "reading"), row("b", "started"), row("c", "reading"));
    expect(rowsMarked()).toEqual([]);
  });

  it("marks only the row that moved on, as a wash, and a second change marks it anew", async () => {
    await queue(row("a", "reading"), row("b", "reading"));
    await queue(row("a", "asking"), row("b", "reading"));
    expect(rowsMarked()).toEqual([expect.stringContaining("a.pdf")]);
    const first = marked()[0]!;
    expect(first.closest("[data-kz-arrival]")?.getAttribute("data-kz-arrival")).toBe("flash");
    expect(first.getAttribute("aria-hidden")).toBe("true");
    // Drawn again with nothing new: the same mark, so the wash does not play again.
    await queue(row("a", "asking"), row("b", "reading"));
    expect(marked()).toEqual([first]);
    await queue(row("a", "starting"), row("b", "reading"));
    expect(marked()).toHaveLength(1);
    expect(marked()[0]).not.toBe(first);
  });

  // The row becomes a link at these stages, so the list draws it anew: the change is known all the same.
  it.each<[CheckStage, CheckStage]>([
    ["reading", "started"],
    ["starting", "started"],
    ["asking", "started"],
    ["reading", "refused"],
    ["starting", "refused"],
    ["refused", "starting"],
  ])("marks the row that goes from %s to %s, once", async (from, to) => {
    await queue(row("a", from), row("b", "reading"));
    await queue(row("a", to), row("b", "reading"));
    expect(rowsMarked()).toEqual([expect.stringContaining("a.pdf")]);
    const [mark] = marked();
    await queue(row("a", to), row("b", "reading"));
    expect(marked()).toEqual([mark]);
  });

  it("knows a change from the first file on: a queue that was empty marks none of the files that land", async () => {
    await queue();
    await queue(row("a", "reading"));
    expect(rowsMarked()).toEqual([]);
    await queue(row("a", "started"));
    expect(rowsMarked()).toEqual([expect.stringContaining("a.pdf")]);
  });
});

const REPORT = {
  rulesetId: "qc-residential-lease",
  rulesetVersion: "2026-06-20",
  jurisdiction: "QC",
  asOf: "2026-10-23",
  summary: { byVerdict: { FAIL: 2 }, blockingFailures: 1, rulesEvaluated: 2 },
  findings: ["le dépôt de sécurité", "aucun animal"].map((quote, i) => ({
    ruleId: `QC-LEASE-00${i + 1}`,
    title: `Constat ${i + 1}`,
    severity: "BLOCKING",
    verdict: "FAIL",
    explanation: "Interdit.",
    method: "DETERMINISTIC",
    evidenceSpan: { quote },
  })),
};
/** An authenticity check of the same file: it examines the file, never the lease. */
const examined = (id: string, status: "running" | "succeeded") => ({
  ...run(id, status),
  studio: "document-authenticity",
  report: status === "succeeded" ? { signals: [] } : null,
});
const run = (id: string, status: "running" | "succeeded" | "failed") => ({
  id,
  studio: "compliance-check",
  status,
  runId: `run_${id}`,
  blueprintVersion: "1.4.0",
  inputs: { jurisdiction: "QC" },
  report: status === "succeeded" ? REPORT : null,
  error: status === "failed" ? "UPSTREAM_TIMEOUT" : null,
  createdAt: "2026-10-23T12:00:00.000Z",
  finishedAt: status === "running" ? null : "2026-10-23T12:00:04.000Z",
});
const leaseWith = (...analyses: (ReturnType<typeof run> | ReturnType<typeof examined>)[]) =>
  documentView.parse({
    id: "d1",
    title: "bail-rosemont-5",
    filename: "bail-rosemont-5.txt",
    mimeType: "text/plain",
    kind: "lease",
    sizeBytes: 3000,
    pages: null,
    hasText: true,
    status: "attention",
    createdAt: "2026-10-23T11:59:00.000Z",
    sha256: "a".repeat(64),
    text: "Le locataire verse le dépôt de sécurité. Il n'a aucun animal.",
    analyses,
    storage: {
      kind: "database",
      endpoint: null,
      region: "ca",
      residency: "canada",
      encrypted: true,
      owner: "krizaka",
      devOnly: false,
    },
    retainUntil: null,
    purged: false,
  });

/** The document page; `answer` is what the server says of the document and of its running check from now on. */
let answer: ReturnType<typeof leaseWith>;
const open = (doc: ReturnType<typeof leaseWith>, tab: "rapport" | "document") => {
  answer = doc;
  vi.stubGlobal("fetch", async (url: string) => {
    const [, id, grants] = /\/analyses\/([^/?]+)(\/grants)?/.exec(String(url)) ?? [];
    const check = id ? { analysis: answer.analyses.find((a) => a.id === id) } : { document: answer };
    const body = grants ? { grants: [], requests: [] } : check;
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  return show(
    <DocumentView
      initial={doc}
      tab={tab}
      perspective="landlord"
      offer={{ studios: ["compliance-check"], jurisdictions: ["QC"], rulesets: ["qc-residential-lease"] } as never}
    />,
  );
};
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const steps = () =>
  [...host.querySelectorAll('[data-testid="check-steps"] > li')].map((li) => li.getAttribute("data-status"));
const report = () => host.querySelector('[data-testid="compliance-report"]');
/** The next look at the running check, then the document read again: two answers, one after the other. */
const POLL = 3000;
const nextLook = async () => {
  await wait(POLL);
  await wait(1);
  await wait(1);
};

describe("the report tab: the last step is ticked, then the report arrives, once", () => {
  it("ticks the last step while the report waits, then marks the report as arrived in the steps' place", async () => {
    vi.useFakeTimers();
    await open(leaseWith(run("a1", "running")), "rapport");
    expect(steps()).toEqual(["done", "done", "current", "upcoming"]);
    answer = leaseWith(run("a1", "succeeded"));
    await nextLook();
    expect(steps()).toEqual(["done", "done", "done", "done"]);
    expect(report()!.closest(".opacity-0")).not.toBeNull();
    expect(marked()).toEqual([]);
    await wait(TICK_MS);
    expect(steps()).toEqual([]);
    expect(report()!.closest(".opacity-0")).toBeNull();
    const [mark] = marked();
    expect(mark!.contains(report())).toBe(true);
    expect(mark!.closest("[data-kz-arrival]")?.getAttribute("data-kz-arrival")).toBe("fade");
    // Later the page is still: the same mark, never a second arrival.
    await wait(POLL * 3);
    expect(marked()).toEqual([mark]);
  });

  it("ticks every step for a file erased with its check too: its text is gone, it was read", async () => {
    vi.useFakeTimers();
    await open(leaseWith(run("a1", "running")), "rapport");
    answer = { ...leaseWith(run("a1", "succeeded")), hasText: false, text: "", purged: true };
    await nextLook();
    expect(steps()).toEqual(["done", "done", "done", "done"]);
  });

  it("marks nothing on a reload: the report is simply there", async () => {
    await open(leaseWith(run("a1", "succeeded")), "rapport");
    expect(report()).not.toBeNull();
    expect(marked()).toEqual([]);
    expect(steps()).toEqual([]);
  });

  it("marks nothing when the check fails: the failure is said, the report shown before stays as it is", async () => {
    vi.useFakeTimers();
    await open(leaseWith(run("a2", "running"), run("a1", "succeeded")), "rapport");
    answer = leaseWith(run("a2", "failed"), run("a1", "succeeded"));
    await nextLook();
    expect(steps()).toEqual([]);
    expect(report()!.closest(".opacity-0")).toBeNull();
    expect(marked()).toEqual([]);
  });

  it("marks nothing when only the address changed while a check runs: the newer report was already there", async () => {
    const doc = leaseWith(run("a3", "running"), run("a2", "succeeded"), run("a1", "succeeded"));
    nav.search = "run=a1";
    await open(doc, "rapport");
    nav.search = "";
    await open(doc, "rapport");
    expect(report()).not.toBeNull();
    expect(marked()).toEqual([]);
  });

  it("shows the report at once under reduced motion, with no step held for the eye", async () => {
    reducedMotion(true);
    vi.useFakeTimers();
    await open(leaseWith(run("a1", "running")), "rapport");
    answer = leaseWith(run("a1", "succeeded"));
    await nextLook();
    expect(steps()).toEqual([]);
    expect(report()!.closest(".opacity-0")).toBeNull();
  });
});

describe("a check that ends beside a report on screen", () => {
  it("keeps the focus where the person is while a new report of the lease takes the place of the last one", async () => {
    vi.useFakeTimers();
    await open(leaseWith(run("a2", "running"), run("a1", "succeeded")), "rapport");
    const button = [...report()!.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Voir dans le fichier"),
    );
    button!.focus();
    answer = leaseWith(run("a2", "succeeded"), run("a1", "succeeded"));
    await nextLook();
    // Held: unseen, never `visibility: hidden`, which takes the focus away for good.
    expect(report()!.closest(".opacity-0")).not.toBeNull();
    expect(button!.closest(".invisible")).toBeNull();
    expect(document.activeElement).toBe(button);
    await wait(TICK_MS);
    expect(button!.closest(".opacity-0")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  const peer = () => host.querySelector('[data-testid="peer-authenticity"]');

  it("marks the authenticity row, as a wash, and leaves the lease's report still", async () => {
    vi.useFakeTimers();
    await open(leaseWith(examined("x1", "running"), run("a1", "succeeded")), "rapport");
    expect(marked()).toEqual([]);
    answer = leaseWith(examined("x1", "succeeded"), run("a1", "succeeded"));
    await nextLook();
    expect(marked()).toEqual([peer()]);
    expect(peer()!.closest("[data-kz-arrival]")?.getAttribute("data-kz-arrival")).toBe("flash");
    expect(report()!.closest(".opacity-0")).toBeNull();
    await wait(POLL * 3);
    expect(marked()).toEqual([peer()]);
  });

  it("marks no row on a reload: the examination was already there", async () => {
    await open(leaseWith(examined("x1", "succeeded"), run("a1", "succeeded")), "rapport");
    expect(peer()).not.toBeNull();
    expect(marked()).toEqual([]);
  });
});

describe("« Voir dans le fichier »: the quoted passage is marked, once", () => {
  it("marks the passage of the opened finding and no other, as a wash", async () => {
    nav.search = "finding=QC-LEASE-002";
    await open(leaseWith(run("a1", "succeeded")), "document");
    expect(host.querySelectorAll("mark")).toHaveLength(2);
    expect(marked().map((el) => [el.closest("mark")?.id, el.textContent])).toEqual([
      ["passage-QC-LEASE-002", "aucun animal"],
    ]);
    expect(marked()[0]!.closest("[data-kz-arrival]")?.getAttribute("data-kz-arrival")).toBe("flash");
  });

  it("brings that passage on screen, where its wash is seen", async () => {
    nav.search = "finding=QC-LEASE-002";
    await open(leaseWith(run("a1", "succeeded")), "document");
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
    expect(scrolled.map((el) => el.closest("mark")?.id)).toEqual(["passage-QC-LEASE-002"]);
  });

  it("washes the passage of a PDF too: the viewer is drawn under the rule that holds its wash", async () => {
    nav.search = "finding=QC-LEASE-002";
    await open({ ...leaseWith(run("a1", "succeeded")), mimeType: "application/pdf" }, "document");
    expect(host.querySelector(`.ym-passages [aria-label="${fr.console.document.viewerRegion}"]`)).not.toBeNull();
  });

  it("marks nothing when no finding was opened", async () => {
    await open(leaseWith(run("a1", "succeeded")), "document");
    expect(host.querySelectorAll("mark")).toHaveLength(2);
    expect(marked()).toEqual([]);
  });
});

const waiting = (
  <DocumentLoading>
    <SegmentLoading shape="detail" />
  </DocumentLoading>
);

describe("from the list to the document: the name goes from the row to the title", () => {
  const summary = (id: string) =>
    ({ ...leaseWith(), id, title: `Bail ${id}`, hasText: true, pages: 1 }) as unknown as DocumentSummary;
  const nameOf = (el: Element | null | undefined) => (el as HTMLElement | null)?.style.viewTransitionName ?? "";
  const link = (id: string) => host.querySelector(`a[href*="/documents/${id}"]`);

  it("gives the opened row, and it alone, the transition name the document's title carries", async () => {
    await show(<DocumentTable rows={[summary("d1"), summary("d2")]} />);
    expect([nameOf(link("d1")), nameOf(link("d2"))]).toEqual(["", ""]);
    link("d1")!.addEventListener("click", (e) => e.preventDefault());
    await act(async () => void link("d1")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    const inRow = nameOf(link("d1"));
    expect(inRow).not.toBe("");
    expect(nameOf(link("d2"))).toBe("");
    // While the document loads, the name already stands as the title: the row's name has somewhere to go.
    await show(waiting);
    const kept = host.querySelector("h1 > span");
    expect([kept?.textContent, nameOf(kept)]).toEqual(["Bail d1", inRow]);
    await open(leaseWith(run("a1", "succeeded")), "rapport");
    const title = host.querySelector("h1 > span");
    expect(nameOf(title)).toBe(inRow);
    // As wide as the page at most, so a name of one long word still wraps on a phone.
    expect(title!.className.split(" ")).toEqual(expect.arrayContaining(["max-w-full", "min-w-0"]));
    // From one tab to the next the title in place stays, not the row's name.
    const shown = title!.textContent;
    await show(waiting);
    expect(host.querySelector("h1 > span")?.textContent).toBe(shown);
  });

  it("leads straight to the report: the address without a tab only redirects, an empty page the name would be lost on", async () => {
    await show(<DocumentTable rows={[summary("d1")]} />);
    expect(link("d1")!.getAttribute("href")).toBe("/fr/app/documents/d1/rapport");
  });

  it.each(["d2", ""])(
    "another document, a reload or the list itself loads with the skeleton alone (%j)",
    async (id) => {
      nav.id = id;
      await show(waiting);
      expect(host.querySelector("h1")).toBeNull();
      expect(host.querySelector('[data-testid="segment-loading"]')).not.toBeNull();
    },
  );

  it("every wait on the way to a document keeps its name: the list's own skeleton is the first one drawn", () => {
    const documents = join(__dirname, "../../app/[locale]/(app)/app/documents");
    for (const wait of ["loading.tsx", "[id]/loading.tsx", "[id]/[tab]/loading.tsx"]) {
      expect(readFileSync(join(documents, wait), "utf8"), wait).toContain("<DocumentLoading>");
    }
  });
});

describe("under reduced motion every mark rests on its final state", () => {
  const css = (specifier: string) => readFileSync(createRequire(__filename).resolve(specifier), "utf8");
  /** The rules inside each `@media (prefers-reduced-motion: <value>)` block. */
  const under = (value: string, sheet: string) =>
    sheet
      .split(`@media (prefers-reduced-motion: ${value}) {`)
      .slice(1)
      .map((rest) => rest.split("\n}")[0])
      .join("\n");

  it("Krizaka UI stops the marks and every shared name; the PDF's passage only washes when movement is welcome", () => {
    const stopped = under("reduce", css("@krizaka/ui/motion.css"));
    expect(stopped).toMatch(/\[data-kz-arrive\][^{]*\{ animation: none !important; \}/);
    expect(stopped).toMatch(/::view-transition-group\(\*\)[^{]*\{ animation: none !important; \}/);
    const app = readFileSync(join(__dirname, "../../app/globals.css"), "utf8");
    expect(under("no-preference", app)).toContain('.ym-passages [data-active="true"]::after');
    expect(app.split("kz-arrive-flash")).toHaveLength(2);
  });
});
