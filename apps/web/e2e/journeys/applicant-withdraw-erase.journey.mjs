// Journey « applicant-withdraw-erase » (journeys.json; krizaka-internal#3432): an applicant opens the link a manager handed over, consents,
// sees the document received, withdraws a consent, then asks for the erasure; the database no longer holds the file. The applicant has
// no account: the page is public by token. The upload and its failed check are not in this slice (they need an engine).
import { readFileSync } from "node:fs";

import { videoContextOptions } from "@krizaka/page-audit/journey";
import { expect, test } from "@playwright/test";

import { activePurposes, heldOf, prepareApplicantLink } from "./applicant-link-fixture.mjs";
import { BASE, SCREENS } from "./session.mjs";

const FR = JSON.parse(readFileSync(new URL("../../messages/fr.json", import.meta.url), "utf8"));
const JOURNEY = JSON.parse(readFileSync(new URL("./journeys.json", import.meta.url), "utf8")).find(
  (j) => j.id === "applicant-withdraw-erase",
);
// A slow phone network: each answer reaches the page a moment after the server recorded the choice. A box that opens again before the
// page shows what was recorded is then clicked on its old state every time, not once in a while (krizaka-internal#8145).
const ANSWER_DELAY_MS = 300;
const slowAnswers = (context) =>
  context.route("**/api/applicant", async (route) => {
    const response = await route.fetch();
    await new Promise((done) => setTimeout(done, ANSWER_DELAY_MS));
    await route.fulfill({ response });
  });
const ERIC = process.env.E2E_EMAIL ?? "eric@demo.verikora.test";

for (const screen of SCREENS) {
  test(`an applicant consents, withdraws a consent and erases the file (${screen.name})`, async ({ browser }, info) => {
    const { id, token } = await prepareApplicantLink(ERIC);
    const filmed = screen.name === "desktop" ? videoContextOptions(JOURNEY, { dir: info.outputDir }) : {};
    const context = await browser.newContext({ viewport: screen.viewport, ...filmed });
    await slowAnswers(context);
    const page = await context.newPage();

    await page.goto(new URL(`/fr/dossier/${token}`, BASE).toString());
    await expect(page.getByTestId("applicant-file"), "the link opens with no account").toBeVisible();
    await expect(page.getByTestId("asked-pay-stub")).toContainText("talon-noa.txt");

    // Consent to the check, then to the keeping; each is recorded.
    await page.getByTestId("consent-DOCUMENT_CHECK").getByRole("checkbox").click();
    await expect.poll(() => activePurposes(id)).toEqual(["DOCUMENT_CHECK"]);
    await page.getByTestId("consent-DOCUMENT_KEEP").getByRole("checkbox").click();
    await expect.poll(() => activePurposes(id)).toEqual(["DOCUMENT_CHECK", "DOCUMENT_KEEP"]);

    // The withdrawal, right after the consent and as fast as the page takes it: the keeping stops, the check stays.
    await page.getByTestId("consent-DOCUMENT_KEEP").getByRole("checkbox").click();
    await expect.poll(() => activePurposes(id), "the withdrawal is recorded").toEqual(["DOCUMENT_CHECK"]);
    expect((await heldOf(id)).documents, "withdrawing a consent is not an erasure").toBe(1);

    // The erasure: asked twice (a confirmation), then the page says so and the rows are gone.
    const erase = page.getByTestId("applicant-erase").getByRole("button");
    await erase.click();
    await erase.click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByTestId("applicant-file"), "the page says it").toContainText(FR.applicant.erased);
    await expect(page.getByTestId("applicant-erase"), "nothing left to erase").toHaveCount(0);

    const held = await heldOf(id);
    expect(held.documents, "the document is gone").toBe(0);
    expect(held.checks, "the checks are gone").toBe(0);
    expect(held.activeConsents, "no consent stays active").toBe(0);
    expect(held.receipts, "a receipt of the deletion is kept").toBe(1);
    expect(held.screening.status).toBe("erased");
    expect(`${held.screening.tenant_name}${held.screening.tenant_email}`, "no name stays").not.toMatch(
      /Noa|Fictif|noa@/i,
    );
    await context.close();
  });
}
