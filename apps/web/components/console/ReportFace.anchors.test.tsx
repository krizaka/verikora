// @vitest-environment jsdom
import { KrizakaQueryProvider } from "@krizaka/query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";

import { I18nProvider } from "@/lib/i18n-client";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import shield from "../../../../scripts/demo-seed/tenant-shield.json";
import { ComplianceReportView } from "./ReportFace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The seeded lease's report as the seed writes it: the tenant-shield findings of the demo document, on the lease shape. */
const seededLease = (id: keyof typeof shield) => ({
  rulesetId: "demo-seeded",
  rulesetVersion: "1",
  jurisdiction: "QC" as const,
  asOf: "2026-10-23",
  summary: { byVerdict: {}, blockingFailures: 0, rulesEvaluated: shield[id].length },
  findings: shield[id],
});

async function draw(report: object) {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    createRoot(host).render(
      <I18nProvider locale="fr" messages={{ fr: { console: fr.console }, en: { console: en.console } }.fr as never}>
        <KrizakaQueryProvider>
          <ComplianceReportView report={report as never} />
        </KrizakaQueryProvider>
      </I18nProvider>,
    );
  });
  return host;
}

describe("the seeded tenant reports draw their finding cards (the visual check's #finding-<ruleId>)", () => {
  it("the lease with no TAL notice draws the card of TS-G-001, which wraps what is long instead of widening the page", async () => {
    const host = await draw(seededLease("bail-rosemont-4-sans-avis-tal"));
    const card = host.querySelector("#finding-TS-G-001");
    expect(card?.querySelector("h4")?.textContent).toContain("Loyer précédent");
    expect(card?.className).toContain("wrap-anywhere");
    expect(card?.className).toContain("min-w-0");
  });

  it("the lease with an illegal payment clause draws the card of TS-P-001", async () => {
    const host = await draw(seededLease("bail-rosemont-5-clause-illegale"));
    expect(host.querySelector("#finding-TS-P-001 h4")?.textContent).toContain("Paiement d'avance");
    expect(host.querySelectorAll("#finding-TS-P-001")).toHaveLength(1);
  });
});
