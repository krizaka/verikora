// Journey « access-closed » (journeys.json; krizaka-internal#8043): the built app, started with APP_ACCESS=closed and no database (the
// project `closed` of playwright.config.mjs). Every page and route of `app/` is asked through the real server: only the public list answers.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { isPublicPath, PUBLIC_ROUTES } from "../../lib/public-routes.mjs";

const APP = fileURLToPath(new URL("../../app", import.meta.url));
const CLOSED = { fr: "Fermé pour l'instant", en: "Closed for now" };
const DOORS = ["sign-in", "sign-up", "sign-up?invite=abc", "forgot-password", "reset-password?token=abc", "app"];

/** One folder of `app/` as an address writes it: a language, a made-up identifier, or its own name. */
const segmentOf = (part) => {
  if (part === "[locale]") {
    return "fr";
  }
  return part.startsWith("[") ? "x" : part;
};
/** The address of a file of `app/`: its route groups dropped, its parameters filled. */
const addressOf = (file) =>
  `/${file
    .split("/")
    .slice(0, -1)
    .filter((part) => !part.startsWith("("))
    .map(segmentOf)
    .join("/")}`;
const addresses = readdirSync(APP, { recursive: true, encoding: "utf8" })
  .filter((file) => /(^|\/)(page\.tsx|route\.tsx?)$/.test(file))
  .map(addressOf);

test("every route outside the public list is closed", async ({ request }) => {
  const asked = [
    ...addresses,
    "/fr/screening/missing.pdf",
    "/anything.json",
    "/.well-known/assetlinks.json",
    "/_next/image?url=%2Fog.png&w=64&q=75",
  ].filter((path) => !isPublicPath(path));
  expect(asked.length, "the census reads the routes that exist").toBeGreaterThan(100);
  const open = [];
  for (const path of asked) {
    const answer = await request.get(path, { maxRedirects: 0 });
    const body = await answer.text();
    const refused =
      answer.status() === 403 && (body.includes("ACCESS_CLOSED") || body.includes('data-testid="product-closed"'));
    if (!refused) {
      open.push(`${path} ${answer.status()}`);
    }
  }
  expect(open).toEqual([]);
  for (const path of [...PUBLIC_ROUTES, "/og.png", "/icon.svg", "/api/healthz"]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  expect(await (await request.get("/api/healthz")).json()).toMatchObject({ access: "closed" });
});

test("every file a public page names in its head is served", async ({ page, request }) => {
  const named = new Set();
  for (const path of PUBLIC_ROUTES) {
    await page.goto(path);
    const links = await page
      .locator('head link[rel~="icon"], head link[rel="apple-touch-icon"], head link[rel="manifest"]')
      .all();
    for (const link of links) {
      named.add(new URL(await link.getAttribute("href"), page.url()).pathname);
    }
  }
  expect(named.size).toBeGreaterThan(3);
  for (const path of named) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
});

test("the home and every door page say closed for now", async ({ page }) => {
  for (const [locale, words] of Object.entries(CLOSED)) {
    await page.goto(`/${locale}`);
    await expect(page.getByTestId("hero-status")).toContainText(words);
    await expect(page.locator("form")).toHaveCount(0);
    await expect(page.locator(`a[href*="/sign-in"], a[href*="/sign-up"], a[href*="/app"]`)).toHaveCount(0);
    for (const door of DOORS) {
      await page.goto(`/${locale}/${door}`);
      await expect(page.getByTestId("product-closed"), `${locale}/${door}`).toContainText(words);
      await expect(page.locator("form"), `${locale}/${door}`).toHaveCount(0);
    }
  }
});
