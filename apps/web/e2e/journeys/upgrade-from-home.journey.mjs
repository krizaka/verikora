// Journey « upgrade-from-home » (journeys.json; krizaka-internal#1901): Eric, signed in, goes from the home's plan line to the in-app
// plans (one step, the app's shell kept, no « Sign in »), chooses the plan on sale (the one-document plan: Agency is « soon », with no button) and the checkout starts. The hosted payment page is the
// processor's: the checkout request is answered here with a test-mode hosted address, and the real test-mode purchase is the
// checkout journey's (scripts/checkout-journey.mjs, Stripe TEST card).
import { expect, test } from "@playwright/test";

import { BASE, sessionsFor, whenHydrated } from "./session.mjs";

test("Eric reaches the plans from the home in one step and starts the checkout of the plan on sale", async ({
  browser,
}, info) => {
  const state = await sessionsFor(browser, info.workerIndex).stateFor("eric");
  const context = await browser.newContext({ storageState: state, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const hosted = "https://checkout.stripe.com/c/pay/cs_test_journey";
  let asked = null;
  await page.route("**/api/billing/checkout", async (route) => {
    asked = route.request().postDataJSON();
    await route.fulfill({ json: { url: hosted } });
  });
  await page.route(hosted, (route) => route.fulfill({ body: "hosted", contentType: "text/html" }));

  await page.goto(new URL("/fr/app", BASE).toString());
  await whenHydrated(page);
  await page.getByTestId("credits").getByRole("link").click();
  await expect(page, "one step from the home").toHaveURL(/\/fr\/app\/plans/);
  await expect(page.getByRole("navigation").first(), "the app's navigation is kept").toBeVisible();
  await expect(page.getByRole("link", { name: /Se connecter/ }), "no « Sign in » for a signed-in user").toHaveCount(0);

  // The plans were reached by an in-app navigation: the page stayed hydrated, so its buttons answer once they are shown.
  await expect(page.getByTestId("plan-document"), "the one-document plan can be bought").toBeVisible();
  await expect(page.getByTestId("plan-agency"), "Agency is not on sale: no button for it").toHaveCount(0);
  await expect(page.locator('[data-soon="agency"]'), "Agency shows « soon »").toBeVisible();
  await expect(
    page.locator('[data-soon="agency"]').getByRole("button"),
    "Agency shows « soon », with no button",
  ).toHaveCount(0);
  await page.getByTestId("plan-document").click();
  await page.waitForURL(hosted, { timeout: 30_000 });
  expect(asked, "the checkout asked for the plan on sale").toEqual({ kind: "document" });
});
