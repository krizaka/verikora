// What the report journeys (journeys.visual.mjs) rest on, on the same seeded pages: a picture that differs only warns on a pull request, these fail.
import { VIEWPORTS } from "@krizaka/page-audit/visual";
import { expect, test } from "@playwright/test";

import { expectCardFits, findingCard } from "./finding-card.mjs";
import { BASE, ILLEGAL_CLAUSE, NO_TAL_NOTICE, reportTitled, settleStream, signIn } from "./seeded-app.mjs";

async function openReport(page, title) {
  await signIn(page);
  await page.goto(new URL(await reportTitled(title)(page, { origin: BASE }), BASE).toString());
  await settleStream(page);
}

for (const [screen, viewport] of Object.entries(VIEWPORTS)) {
  test.describe(`on a ${screen} screen`, () => {
    test.use({ viewport });

    test("the seeded lease with no TAL notice draws the card of TS-G-001 inside the page's width", async ({ page }) => {
      await openReport(page, NO_TAL_NOTICE);
      await expectCardFits(page, "TS-G-001");
    });

    test("the seeded lease with an illegal payment clause draws the card of TS-P-001", async ({ page }) => {
      await openReport(page, ILLEGAL_CLAUSE);
      await expectCardFits(page, "TS-P-001");
    });

    test("a finding whose card is absent is said missing, one wider than the page is said overflowing", async ({
      page,
    }) => {
      await openReport(page, ILLEGAL_CLAUSE);
      const card = findingCard(page, "TS-P-001");
      await card.evaluate((el) => el.style.setProperty("width", "3000px"));
      await expect(expectCardFits(page, "TS-P-001")).rejects.toThrow("finding TS-P-001 overflows");
      await card.evaluate((el) => el.remove());
      await expect(expectCardFits(page, "TS-P-001")).rejects.toThrow("finding TS-P-001 is missing");
    });
  });
}
