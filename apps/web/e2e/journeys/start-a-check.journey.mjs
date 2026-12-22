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
 * The request that starts a check: `POST /api/documents/{id}`. When it never comes, the failure says what was expected of it (`why`)
 * and the known cause, not a bare timeout: for Eric the page is given three lease jurisdictions (QC, FR, BE-WAL), so a named « Bail »
 * is held for the report tab, and « Vérifier à nouveau » follows the page's `?type=`, not the stored type (krizaka-internal#7664).
 */
const startRequest = (page, why) =>
  page
    .waitForRequest((r) => r.method() === "POST" && /\/api\/documents\/[^/]+$/.test(new URL(r.url()).pathname), {
      timeout: 30_000,
    })
    .catch((error) => {
      throw new Error(`${why}: no POST /api/documents/{id} within 30 s (krizaka-internal#7664). ${error.message}`);
    });

// krizaka-internal#3981: naming the document starts the check with no second click, and the same file dropped again is not asked twice.
for (const locale of ["fr", "en"]) {
  test(`Eric names the document: POST /api/documents/{id} starts the check, a re-drop does not ask again (${locale})`, async ({
    browser,
  }, info) => {
    const screen = SCREENS.find((s) => s.viewport.width >= 1024) ?? SCREENS[0];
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
      buffer: Buffer.from(`Un papier sans titre ${Date.now()} ${locale}, que Verikora ne reconnaît pas.`),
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
    await expect(
      page.getByTestId("check-steps").or(page.getByTestId("compliance-report")),
      "the report shows the running check, or its result",
    ).toBeVisible({ timeout: 30_000 });

    // The same file again: the page says it is already there (krizaka-internal#3986) and asks nothing; « check again » starts it with the stored type.
    await page.goto(`/${locale}/app/check`);
    await whenHydrated(page);
    await dropFile(page, paper, { duplicate: true });
    await expect(page.getByTestId("duplicate-choice"), "the page says the file is already stored").toBeVisible();
    await expect(page.getByTestId("check-kind-question"), "a stored file is not asked twice").toHaveCount(0);
    const again = startRequest(page, "« Vérifier à nouveau » starts the stored file with its stored type");
    await page.getByTestId("duplicate-choice").getByRole("button").click();
    await again;
    await expect(page.getByTestId("check-kind-question"), "the stored type is not asked again").toHaveCount(0);
    await page.context().close();
  });
}
