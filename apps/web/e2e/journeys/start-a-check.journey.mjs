// Journey « start-a-check » (journeys.json; krizaka-internal#1899): Eric drops a document on « Vérifier un document », the question
// « Quel document ? » is in view at once (no scroll, even on a phone), he answers « Bail » and the report opens.
import { readFileSync } from "node:fs";

import { videoContextOptions } from "@krizaka/page-audit/journey";
import { expect, test } from "@playwright/test";

import { asNewFile, dropFile, openAs, SCREENS, whenHydrated } from "./session.mjs";

const JOURNEY = JSON.parse(readFileSync(new URL("./journeys.json", import.meta.url), "utf8")).find(
  (j) => j.id === "start-a-check",
);

const PHONE = SCREENS.find((s) => s.viewport.width <= 430) ?? { name: "phone", viewport: { width: 390, height: 844 } };

test(`drop zone is in the viewport at first paint and QC catalogue is first (${PHONE.name})`, async ({
  browser,
}, info) => {
  const page = await openAs({
    browser,
    info,
    persona: "eric",
    screen: PHONE,
    journey: JOURNEY,
    videoContextOptions,
    path: "/fr/app/check",
  });

  const drop = page.getByTestId("check-drop");
  await drop.waitFor({ state: "visible" });
  await expect
    .poll(
      async () => {
        const box = await drop.boundingBox();
        return Boolean(box && box.y >= 0 && box.y + box.height <= PHONE.viewport.height);
      },
      { message: "the drop zone is fully within the 844 px viewport without scrolling" },
    )
    .toBe(true);

  const rows = page.locator('[data-testid="check-catalogue"] li');
  await expect(rows.first(), "the first catalogue item is a Québec check").toContainText("Québec");
  await expect(
    rows,
    "a Québec landlord is offered the lease, the notices, the supplier invoice they receive and the file's authenticity, nothing else",
  ).toHaveCount(5);
  await expect(page.getByTestId("check-catalogue")).not.toContainText(/France|Wallonie/);

  await page.context().close();
});

for (const screen of SCREENS) {
  test(`Eric drops a document, answers « Quel document ? » in view and reaches the report (${screen.name})`, async ({
    browser,
  }, info) => {
    const page = await openAs({
      browser,
      info,
      persona: "eric",
      screen,
      journey: JOURNEY,
      videoContextOptions,
      path: "/fr/app/check",
    });

    const catalogue = page.getByTestId("check-catalogue");
    await expect(catalogue.locator("li").first(), "Québec first").toContainText("Québec");
    await expect(catalogue, "filtered to the account's territory").not.toContainText(
      /France|Wallonie|Contrat de service/,
    );

    const flow = page.getByTestId("check-flow");
    if (screen.viewport.width >= 1024) {
      await expect(flow, "the four steps are shown before the drop (desktop)").toBeVisible();
    } else {
      await expect(flow, "the flow steps are hidden on phone").toBeHidden();
    }
    // A text the engine cannot place: it asks which document it is. New for every screen: the same bytes twice are a duplicate, never asked.
    await dropFile(page, {
      name: "papier.txt",
      mimeType: "text/plain",
      buffer: asNewFile(Buffer.from("Un papier sans titre, que Verikora ne reconnaît pas."), { text: true }),
    });

    const question = page.getByTestId("check-kind-question");
    await expect(question, "« Quel document ? » appears").toBeVisible({ timeout: 30_000 });
    await expect
      .poll(
        async () => {
          const box = await question.boundingBox();
          return Boolean(box && box.y >= 0 && box.y + box.height <= screen.viewport.height);
        },
        { message: "the question is on the screen" },
      )
      .toBe(true);

    await question.getByRole("radio", { name: /Bail/ }).click();
    await expect(page, "the report opens").toHaveURL(/\/app\/documents\/[^/]+\/rapport/, { timeout: 30_000 });
    await page.context().close();
  });
}

/**
 * The request that starts a check: `POST /api/documents/{id}`. When it never comes, the failure says what was expected of it (`why`),
 * not a bare timeout: for Eric it means the page no longer gives the check his territory's lease, or the stored type (krizaka-internal#7664).
 */
const startRequest = (page, why) =>
  page
    .waitForRequest((r) => r.method() === "POST" && /\/api\/documents\/[^/]+$/.test(new URL(r.url()).pathname), {
      timeout: 30_000,
    })
    .catch((error) => {
      throw new Error(`${why}: no POST /api/documents/{id} within 30 s (krizaka-internal#7664). ${error.message}`);
    });

/**
 * The same file again. It was not kept, so the end of its check erased it: this drop brings it back with the type Eric named, and its
 * check starts at once, without asking him again (krizaka-internal#8476).
 */
const dropAgain = async (page, paper, locale) => {
  await page.goto(`/${locale}/app/check`);
  await whenHydrated(page);
  const again = startRequest(page, "dropping an erased file again starts its check with the type named before");
  await dropFile(page, paper);
  expect((await again).postDataJSON(), "the named type is kept").toMatchObject({ studio: "compliance-check" });
  await expect(page.getByTestId("check-kind-question"), "the stored type is not asked again").toHaveCount(0);
};

// krizaka-internal#3981: naming the document starts the check with no second click, and the same file dropped again is not asked twice.
const EACH_LOCALE_AND_SCREEN = ["fr", "en"].flatMap((locale) => SCREENS.map((screen) => ({ locale, screen })));
for (const { locale, screen } of EACH_LOCALE_AND_SCREEN) {
  test(`Eric names the document: POST /api/documents/{id} starts the check, a re-drop does not ask again (${locale}, ${screen.name})`, async ({
    browser,
  }, info) => {
    const page = await openAs({
      browser,
      info,
      persona: "eric",
      screen,
      journey: JOURNEY,
      videoContextOptions,
      path: `/${locale}/app/check`,
    });
    const paper = {
      name: "papier-sans-titre.txt",
      mimeType: "text/plain",
      // A text the engine cannot place, unique per run so it is never a duplicate of an earlier run's file.
      buffer: Buffer.from(
        `Un papier sans titre ${Date.now()} ${locale} ${screen.name}, que Verikora ne reconnaît pas.`,
      ),
    };
    await dropFile(page, paper);
    const question = page.getByTestId("check-kind-question");
    await expect(question, "the question is asked for a text nobody recognised").toBeVisible({ timeout: 30_000 });
    // Listened for from the click that names the document: the request is its consequence, and the wait must not count the drop, the reading of the file and the question before it.
    const started = startRequest(page, "naming the document starts the check");
    await question.getByRole("radio", { name: locale === "fr" ? /Bail/ : /Lease/ }).click();
    expect((await started).postDataJSON(), "choosing the type sends the start, no second click").toMatchObject({
      studio: "compliance-check",
    });
    await expect(page).toHaveURL(/\/app\/documents\/[^/]+\/rapport/, { timeout: 30_000 });
    await expect(page.getByTestId("compliance-report"), "the check ends and its report is shown").toBeVisible({
      timeout: 60_000,
    });

    await dropAgain(page, paper, locale);
    await page.context().close();
  });
}
