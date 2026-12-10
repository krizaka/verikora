// Journey « delete-a-collection » (journeys.json; krizaka-internal#3985): Eric deletes a collection from its own page and lands on his
// library with a confirmation toast, never on the deleted collection's dead address. The collection is made through the API first.
import { readFileSync } from "node:fs";

import { videoContextOptions } from "@krizaka/page-audit/journey";
import { expect, test } from "@playwright/test";

import { BASE, openAs, SCREENS } from "./session.mjs";

const JOURNEYS = JSON.parse(readFileSync(new URL("./journeys.json", import.meta.url), "utf8"));
const JOURNEY = JOURNEYS.find((j) => j.id === "delete-a-collection");
const NAME = "Journey à supprimer";

/** Creates an empty collection in Eric's first library through the signed-in page's own session; returns its id. */
async function makeCollection(page) {
  return page.evaluate(async (name) => {
    const list = await fetch("/api/libraries");
    if (!list.ok) throw new Error(`libraries ${list.status}`);
    const { libraries } = await list.json();
    const res = await fetch("/api/collections", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ libraryId: libraries[0].id, name }),
    });
    if (!res.ok) throw new Error(`create ${res.status}: ${await res.text()}`);
    return (await res.json()).collection.id;
  }, NAME);
}

test.describe.configure({ mode: "serial" });

for (const screen of SCREENS) {
  test(`Eric deletes a collection from its page and lands on the library with a confirmation (${screen.name})`, async ({
    browser,
  }, info) => {
    const page = await openAs({
      browser,
      info,
      persona: "eric",
      screen,
      journey: JOURNEY,
      videoContextOptions,
      path: "/fr/app",
    });
    try {
      const id = await makeCollection(page);
      await page.goto(new URL("/fr/app", BASE).toString());
      await page.getByRole("link", { name: NAME }).first().click();
      await expect(page).toHaveURL(new RegExp(`${id}`));
      await page.getByRole("button", { name: `Actions pour ${NAME}` }).click();
      await page.getByRole("menuitem", { name: "Supprimer" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
      await expect(page, "the user lands on the library, not on the dead collection").toHaveURL(/\/fr\/app$/);
      await expect(page.getByText(`« ${NAME} » supprimé.`), "the confirmation shows").toBeVisible();
    } finally {
      await page.context().close();
    }
  });
}
