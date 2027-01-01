// The card of a finding in a seeded report, read the way a person reads it: by the title it prints, in the report on screen.
// A card carries no id (`AnalysisReport` of @krizaka/ui writes none), so `#finding-<ruleId>` finds nothing (krizaka-internal#7415).
import { readFileSync } from "node:fs";

import { expect } from "@playwright/test";

/** The findings the seed writes on the demo leases (the seed reads the same file): the title of a rule is never typed here. */
const SEEDED = Object.values(
  JSON.parse(readFileSync(new URL("../../../../scripts/demo-seed/tenant-shield.json", import.meta.url), "utf8")),
).flat();

function titleOf(ruleId) {
  const title = SEEDED.find((f) => f.ruleId === ruleId)?.title;
  if (!title) {
    throw new Error(`no seeded lease has a finding ${ruleId} (scripts/demo-seed/tenant-shield.json)`);
  }
  return title;
}

const reportOf = (page) => page.getByTestId("compliance-report");

/** The card of a finding on screen. By role: a card inside a closed fold is not on screen, so it is not found. */
export const findingCard = (page, ruleId) =>
  reportOf(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: titleOf(ruleId), exact: true }) });

/** Runs in the browser: the card's content is wider than the card, the card leaves the screen, or the page scrolls sideways. */
function isTooWide(card) {
  const { left, right } = card.getBoundingClientRect();
  const screen = document.documentElement.clientWidth;
  return (
    card.scrollWidth > card.clientWidth + 1 ||
    left < 0 ||
    right > screen + 1 ||
    document.documentElement.scrollWidth > screen + 1
  );
}

/** One card of the finding is on screen, inside the page's width. A card that is not drawn is said missing, never overflowing, and at once: not after a timeout. */
export async function expectCardFits(page, ruleId) {
  await expect(reportOf(page), "the compliance report is on the page").toBeVisible();
  const card = findingCard(page, ruleId);
  const drawn = await card.count();
  expect(drawn, `finding ${ruleId} is missing: its card is not in the report`).toBeGreaterThan(0);
  expect(drawn, `finding ${ruleId} is drawn more than once`).toBe(1);
  expect(await card.evaluate(isTooWide), `finding ${ruleId} overflows its card or the page`).toBe(false);
}
