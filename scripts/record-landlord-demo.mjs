#!/usr/bin/env node
// MANUAL TOOL (ADR-026), run by a person; owner: verikora lane; listed in README.md « Manual tools ».
// « The three-minute reading of the sample lease » (verikora#4814): the landlord demo persona `demo-landlord` (never an administrator) opens
// the one sample lease of the fictitious cast, has it read by the Québec lease check (a real Sovkora run), reads the finding from
// the landlord's side with the Civil Code articles and the quoted passage, takes the signed PDF and verifies its seal.
// The lease alone: no candidate, no personal data. EN and FR, each with its WebVTT captions; `--voice` adds a narrated file.
//
//   E2E_DEMO_EMAIL=… E2E_DEMO_PASSWORD=… node scripts/record-landlord-demo.mjs <out-dir> [--device phone|desktop] [--voice]
//
// Same steps as the journey `landlord-demo` (apps/web/e2e/journeys). Credentials stay in the environment and are never printed.
// The waiting for Sovkora is sped up (said in the metadata and in the narration); nothing else is cut.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { WORDS } from "./lib/landlord-demo-words.mjs";
import { createTake } from "./lib/take.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const out = path.resolve(args[0] ?? "record-out");
const device = flag("device", "desktop");
const voice = args.includes("--voice");
const BASE = (process.env.APP_BASE_URL ?? "https://dev.verikora.com").replace(/\/$/, "");
const need = (n) => {
  if (!process.env[n]) throw new Error(`${n} is required`);
  return process.env[n];
};
const email = need("E2E_DEMO_EMAIL");
const password = need("E2E_DEMO_PASSWORD");

const LOCALES = ["en", "fr"];
const VOICES = { en: "Samantha", fr: "Amélie" };
const VIEWPORT = device === "phone" ? { width: 390, height: 844 } : { width: 1280, height: 800 };
const LEASE = /logement témoin|sample (flat|lease)/i;
const MENU_PDF = { en: "Download the PDF", fr: "Télécharger le PDF" };

async function readLease(locale) {
  const take = await createTake({
    chromium,
    base: BASE,
    viewport: VIEWPORT,
    scale: device === "phone" ? 2 : 1,
    locale,
    outDir: path.join(out, device),
    name: `verikora-landlord-demo-${locale}`,
    mobile: device === "phone",
    words: WORDS,
    voices: VOICES,
  });
  const { page, context } = take;
  const hold = (ms) => page.waitForTimeout(ms);
  const signIn = await context.request.post(`${BASE}/api/auth/sign-in`, { data: { email, password } });
  if (!signIn.ok()) throw new Error(`sign-in refused (${signIn.status()})`);

  await page.goto(`${BASE}/${locale}/app/documents`, { waitUntil: "networkidle" });
  await take.start();
  take.beat("intro");
  await take.speak("intro");

  take.beat("library");
  const link = page.locator('a[href*="/app/documents/"]', { hasText: LEASE }).first();
  await link.waitFor({ timeout: 30_000 });
  await take.speak("library");

  take.beat("lease");
  await link.click();
  await page.waitForURL(/\/app\/documents\//);
  await page.waitForLoadState("networkidle");
  const id = page.url().match(/\/app\/documents\/([^/?#]+)/)?.[1];
  if (!id) throw new Error("the lease has no id in its address");
  await take.speak("lease");

  take.beat("check");
  await take.speak("check");
  take.beat("running");
  const report = page.getByTestId("compliance-report");
  const done = take.fast(8);
  await page.goto(`${BASE}/${locale}/app/documents/${id}/rapport`, { waitUntil: "networkidle" });
  await report.waitFor({ timeout: 240_000 });
  done();
  await take.speak("running");

  take.beat("finding");
  await report.scrollIntoViewIfNeeded();
  await take.speak("finding");
  take.beat("citation");
  await report
    .getByText(/Code civil du Québec|Civil Code/)
    .first()
    .scrollIntoViewIfNeeded();
  await take.speak("citation");
  take.beat("landlord");
  await report
    .getByText(/Pour le locateur|For the landlord/)
    .first()
    .scrollIntoViewIfNeeded();
  await take.speak("landlord");
  take.beat("quote");
  await page.locator('[data-testid="finding-citation"]').first().scrollIntoViewIfNeeded();
  await take.speak("quote");

  take.beat("pdf");
  await page.getByTestId("document-menu").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: MENU_PDF[locale] }).click(),
  ]);
  const bytes = readFileSync(await download.path());
  await take.speak("pdf");

  take.beat("seal");
  await page.goto(`${BASE}/${locale}/app/verifications/report`, { waitUntil: "networkidle" });
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: download.suggestedFilename(), mimeType: "application/pdf", buffer: bytes });
  await page.locator("form button[type=submit]").first().click();
  await page.getByTestId("verify-ok").waitFor({ timeout: 30_000 });
  await hold(800);
  await take.speak("seal");

  take.beat("outro");
  await take.speak("outro");
  const meta = await take.finish({ voice });
  process.stdout.write(
    `${device}/${locale}: ${meta.seconds} s, ${meta.calls.filter((c) => c.status >= 500).length} server errors\n`,
  );
}

for (const locale of LOCALES) await readLease(locale);
