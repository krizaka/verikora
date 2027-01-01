// @vitest-environment jsdom
import { KrizakaQueryProvider } from "@krizaka/query";
import { type Jurisdiction, JURISDICTIONS } from "@verikora/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n-client";
import fr from "@/messages/console/fr.json";

import { DocumentView } from "./DocumentView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  usePathname: () => "/fr/app/documents/d1/rapport",
  useSearchParams: () => new URLSearchParams(),
}));

const lease = {
  id: "d1",
  title: "bail",
  filename: "bail.pdf",
  mimeType: "application/pdf",
  kind: "lease",
  sizeBytes: 3000,
  pages: 1,
  hasText: true,
  status: "ready",
  createdAt: "2026-10-23T11:59:00.000Z",
  sha256: "a".repeat(64),
  text: "Bail",
  analyses: [] as unknown[],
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
  insight: null,
};
const failedUnder = (jurisdiction: string, ruleset?: string) => ({
  id: "a1",
  studio: "compliance-check",
  status: "failed",
  runId: "run_1",
  blueprintVersion: null,
  inputs: { jurisdiction, ...(ruleset ? { ruleset } : {}) },
  report: null,
  error: "UPSTREAM_TIMEOUT",
  createdAt: "2026-10-23T12:00:00.000Z",
  finishedAt: "2026-10-23T12:00:04.000Z",
});

/** The same lease checked to the end: its report is shown, and the form waits behind « check again ». */
const checkedUnder = (jurisdiction: string) => ({
  ...failedUnder(jurisdiction),
  status: "succeeded",
  blueprintVersion: "1.4.0",
  error: null,
  report: {
    rulesetId: "fr-residential-lease",
    rulesetVersion: "2026-06-20",
    jurisdiction,
    asOf: "2026-10-23",
    summary: { byVerdict: { PASS: 1 }, blockingFailures: 0, rulesEvaluated: 1 },
    findings: [
      { ruleId: "FR-1", title: "Durée", severity: "INFO", verdict: "PASS", explanation: "ok", method: "DETERMINISTIC" },
    ],
  },
});

let root: Root | null = null;
let host: HTMLElement;
const sent: unknown[] = [];

beforeEach(() => {
  // jsdom has none; the page's tabs measure themselves with it.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        sent.push(JSON.parse(init.body ?? "{}"));
      }
      // The grants and requests are the sharing panel's, shown beside a finished report.
      return Response.json({ document: lease, grants: [], requests: [] }, { status: 200 });
    }),
  );
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  sent.length = 0;
  vi.unstubAllGlobals();
});

const open = async (
  territory: string,
  extra: Partial<typeof lease> = {},
  jurisdictions: readonly Jurisdiction[] = JURISDICTIONS,
) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <I18nProvider locale="fr" messages={{ console: fr.console } as never}>
        <KrizakaQueryProvider>
          <DocumentView
            initial={{ ...lease, ...extra } as never}
            tab="rapport"
            perspective="landlord"
            territory={territory}
            offer={{
              studios: ["compliance-check"],
              jurisdictions,
              rulesets: ["qc-residential-lease", "qc-invoice"],
            }}
          />
        </KrizakaQueryProvider>
      </I18nProvider>,
    );
  });
};
const law = () => host.querySelector<HTMLSelectElement>('select[name="jurisdiction"]')!;
const run = async () => {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === fr.console.analysis.run)!;
  await act(async () => button.click());
};

describe("the law the new-check form starts on (krizaka-internal#8168)", () => {
  it.each(["FR", "BE-WAL"])("the account's own law is preselected and sent (%s)", async (territory) => {
    await open(territory);
    expect(law().value).toBe(territory);
    await run();
    expect(sent).toEqual([expect.objectContaining({ studio: "compliance-check", jurisdiction: territory })]);
    expect(sent[0]).not.toHaveProperty("ruleset");
  });

  it("a Quebec account starts on Quebec law", async () => {
    await open("QC");
    expect(law().value).toBe("QC");
    await run();
    expect(sent).toEqual([expect.objectContaining({ jurisdiction: "QC", ruleset: expect.stringContaining("qc-") })]);
  });

  it("a retry keeps the law of the failed check", async () => {
    await open("QC", { analyses: [failedUnder("FR")] });
    expect(law().value).toBe("FR");
  });

  it("a retry of a Quebec lease check keeps Quebec law", async () => {
    await open("FR", { analyses: [failedUnder("QC", "qc-residential-lease/2026-10-24")] });
    expect(law().value).toBe("QC");
  });

  it("a failed check of another kind names no law for a lease", async () => {
    await open("FR", { analyses: [failedUnder("QC", "qc-visit-notice")] });
    expect(law().value).toBe("FR");
  });

  it("a failed check of another kind leaves an unknown territory to be asked", async () => {
    await open("ZZ", { analyses: [failedUnder("QC", "qc-visit-notice")] });
    expect(law().value).toBe("");
  });

  it("an unknown territory asks for a choice", async () => {
    await open("ZZ");
    expect(law().value).toBe("");
    await run();
    expect(sent).toEqual([]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(fr.console.analysis.jurisdictionPick);
    await act(async () => {
      law().value = "FR";
      law().dispatchEvent(new Event("change", { bubbles: true }));
    });
    await run();
    expect(sent).toEqual([expect.objectContaining({ jurisdiction: "FR" })]);
  });

  it("an invoice, which has no such menu, starts whatever the territory", async () => {
    await open("ZZ", { kind: "invoice" });
    expect(law()).toBeNull();
    await run();
    expect(sent).toEqual([expect.objectContaining({ ruleset: expect.stringContaining("qc-invoice") })]);
  });

  it("another date keeps the law of the report", async () => {
    await open("QC", { analyses: [checkedUnder("FR")] });
    const again = [...host.querySelectorAll("button")].find((b) => b.textContent === fr.console.reportFace.recheck)!;
    await act(async () => again.click());
    expect(document.querySelector<HTMLSelectElement>('select[name="jurisdiction"]')?.value).toBe("FR");
  });

  it("a later check that failed and read no law leaves the report's own", async () => {
    const authenticity = { ...failedUnder("QC"), id: "a2", studio: "document-authenticity", inputs: {} };
    await open("QC", { analyses: [authenticity, checkedUnder("FR")] });
    const again = [...host.querySelectorAll("button")].find((b) => b.textContent === fr.console.reportFace.recheck);
    await act(async () => again?.click());
    expect(document.querySelector<HTMLSelectElement>('select[name="jurisdiction"]')?.value).toBe("FR");
  });

  it("a law no longer offered is asked again", async () => {
    await open("QC", { analyses: [failedUnder("FR")] }, ["QC", "BE-WAL"]);
    expect(law().value).toBe("");
    await run();
    expect(sent).toEqual([]);
  });
});
