// The main journeys of Verikora, compared to their baselines (krizaka/.github#375), as the seeded persona Éric (the cast,
// krizaka/.github#356: scripts/demo-seed, CI-only credentials, never a real account).
import { defineJourneyTests } from "@krizaka/page-audit/visual";
import { expect, test } from "@playwright/test";

import { expectCardFits, findingCard } from "./finding-card.mjs";
import { BASE, ILLEGAL_CLAUSE, NO_TAL_NOTICE, NOW, reportTitled, settleStream, signIn } from "./seeded-app.mjs";

const LIVE = ["time", "[data-live]"];
/** The report of the first seeded document (its id is random). */
async function firstReport(page, { origin }) {
  await page.goto(new URL("/fr/app/documents", origin).toString());
  const href = await page.locator('a[href*="/app/documents/"]').first().getAttribute("href");
  const id = href?.match(/\/app\/documents\/([^/?#]+)/)?.[1];
  if (!id) throw new Error("no seeded document on the library: is the cast seeded?");
  return `/fr/app/documents/${id}/rapport`;
}

/** The seeded applicant file, with two figures typed in the rent-share section (information only, in memory). */
async function firstFile(page, { origin }) {
  await page.goto(new URL("/fr/app/dossiers", origin).toString());
  const href = await page.locator('a[href*="/app/dossiers/"]').first().getAttribute("href");
  const id = href?.match(/\/app\/dossiers\/([^/?#]+)/)?.[1];
  if (!id) throw new Error("no seeded applicant file: is the cast seeded?");
  return `/fr/app/dossiers/${id}`;
}
/** The hydrated first paint, settled: the account picture decoded (the initial gives way to it). The date in words is the server's, frozen by APP_VISUAL_NOW (scripts/ci-visual-start.sh). */
async function settleHeaderLive(page) {
  // The home no longer writes the date in words (verikora#680: « Check a document » is its one action); the check page still does.
  if (!/\/app\/?$/.test(new URL(page.url()).pathname))
    await page.locator('time[data-testid="today"]').first().waitFor();
  await page.waitForFunction(() =>
    [...document.images].some((img) => img.getBoundingClientRect().top < 120 && img.complete && img.naturalWidth > 0),
  );
}
/** The finding's card is in the report and inside its width, then at the top of the screen, so the capture shows it and not the header. */
const showFinding = (ruleId) => async (page) => {
  await expectCardFits(page, ruleId);
  await findingCard(page, ruleId).evaluate((card) => card.scrollIntoView({ block: "start" }));
};
async function typeRentShare(page) {
  await page.locator("#rent-share-rent").fill("1450");
  await page.locator("#rent-share-income").fill("4200");
  await page.locator('[data-testid="rent-share-result"] p').first().waitFor();
  // The page's own lists (the active links) load after the first paint and change its height, hence where the scroll stops: settle first.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.getElementById("rent-share-title")?.scrollIntoView({ block: "start" }));
}

/** An id is in a page once (invalid HTML and broken labels otherwise): the duplicates are named with the chain of their parents. */
async function expectUniqueIds(page) {
  const duplicates = await page.evaluate(() => {
    const where = (el) => {
      const chain = [];
      for (let n = el; n && n !== document.body && chain.length < 5; n = n.parentElement)
        chain.push(`${n.localName}${n.id ? `#${n.id}` : ""}${n.hidden ? "[hidden]" : ""}`);
      return chain.join(" < ");
    };
    const seen = new Map();
    for (const el of document.querySelectorAll("[id]")) seen.set(el.id, [...(seen.get(el.id) ?? []), where(el)]);
    return [...seen].filter(([, places]) => places.length > 1).map(([id, places]) => `${id}: ${places.join(" | ")}`);
  });
  expect(duplicates, "ids that appear twice in the page").toEqual([]);
}
/** Every journey with JavaScript starts from a settled page whose ids are unique, then runs its own `ready`. */
const withSettledDom = (journey) =>
  journey.firstPaint === true
    ? journey
    : {
        ...journey,
        ready: async (page) => {
          await settleStream(page);
          await expectUniqueIds(page);
          if (typeof journey.ready === "string") await page.locator(journey.ready).first().waitFor();
          else if (journey.ready) await journey.ready(page);
        },
      };

defineJourneyTests({
  test,
  expect,
  base: BASE,
  signIn,
  ...(NOW ? { now: NOW } : {}),
  journeys: [
    { name: "landing", path: "/fr", mask: LIVE },
    { name: "pricing", path: "/fr/pricing", mask: LIVE },
    { name: "sign-in", path: "/fr/sign-in" },
    { name: "app-home", path: "/fr/app", session: true, mask: LIVE },
    // The library, where the bookmarks live (#339): the guard they lacked.
    { name: "documents", path: "/fr/app/documents", session: true, mask: LIVE },
    { name: "document-report", path: firstReport, session: true, mask: LIVE },
    // The tenant-shield findings in the report (verikora#104): Section G with the deadline and the facts for the TAL; the payment clauses (art. 1904).
    {
      name: "report-section-g",
      path: reportTitled(NO_TAL_NOTICE),
      session: true,
      ready: showFinding("TS-G-001"),
      mask: LIVE,
    },
    {
      name: "report-payment-clauses",
      path: reportTitled(ILLEGAL_CLAUSE),
      session: true,
      ready: showFinding("TS-P-001"),
      mask: LIVE,
    },
    { name: "file-rent-share", path: firstFile, session: true, ready: typeRentShare, mask: LIVE },
    // The first paint of a signed-in page: the HTML the server sent, and the hydrated page while the account query is pending (krizaka-ui#827).
    { name: "app-home", path: "/fr/app", session: true, firstPaint: true, viewports: ["phone"], mask: LIVE },
    {
      name: "app-home-pending",
      path: "/fr/app",
      session: true,
      firstPaint: { hold: ["**/api/me"] },
      ready: settleHeaderLive,
      viewports: ["phone"],
      mask: LIVE,
    },
  ].map(withSettledDom),
});
