// Who signs in, and how: the seeded persona, once per worker (the kit reuses the browser state after the first sign-in).
import { tmpdir } from "node:os";
import { join } from "node:path";

import { personaSessions, seededPersona } from "@krizaka/page-audit/journey";
import { expect } from "@playwright/test";
import pg from "pg";

import { pgClientOptions } from "../../scripts/pg-client-options.mjs";

export const BASE = process.env.VISUAL_BASE_URL ?? "http://localhost:3000";
// CI-only credentials of the seeded cast (scripts/ci-visual-start.sh), never a real account.
export const CAST = {
  eric: {
    email: process.env.E2E_EMAIL ?? "eric@demo.verikora.test",
    password: process.env.E2E_PASSWORD ?? "ci-only-demo-password-0123",
  },
  // The landlord demo (verikora#4785): not in the cast, seeded by `demo-seed --persona demo-landlord`; one sample lease, no candidate data.
  "demo-landlord": {
    email: process.env.E2E_DEMO_EMAIL ?? "demo-landlord@demo.verikora.test",
    password: process.env.E2E_DEMO_PASSWORD ?? "ci-only-demo-password-0123",
  },
  // The cast's Camille holds no document and no dossier: a person on their first day (the local cast secret of a CI database).
  camille: {
    email: process.env.E2E_CAMILLE_EMAIL ?? "camille@demo.verikora.test",
    password: process.env.E2E_CAMILLE_PASSWORD ?? "local-cast-password-0123",
  },
};

/**
 * Makes the persona a new account again (no perspective), so a journey that starts from the first run does not depend on the
 * order of its tests: each one changes the side it lands on (krizaka-internal#2291). The database is the CI one of
 * scripts/ci-visual-start.sh; without DATABASE_URL the journey fails, it never runs on a stale state.
 */
export async function resetToNewAccount(id) {
  await setPerspective(id, null);
}

/** Sets the side (`accounts.perspective`) of a seeded persona: a journey about roles states the role it signs in with. */
export async function setPerspective(id, perspective) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required: the first-run journey resets its account before each test");
  const client = new pg.Client(pgClientOptions());
  await client.connect();
  try {
    const { rowCount } = await client.query("UPDATE accounts SET perspective = $2 WHERE email = $1", [
      seededPersona(CAST, id).email,
      perspective,
    ]);
    if (rowCount !== 1) throw new Error(`the seeded persona ${id} is not in the database`);
  } finally {
    await client.end();
  }
}

/**
 * Makes the compliance check of a seeded document a recorded engine run (`seeded` false: it can be certified and shared) or a demo
 * check again (`seeded` true). The seed's checks are demo ones, which are never certified: a journey that shares a report needs the other.
 */
export async function markSeededCheck(titlePart, seeded) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required: the share journey marks its document's check");
  const client = new pg.Client(pgClientOptions());
  await client.connect();
  try {
    const { rowCount } = await client.query(
      `UPDATE analyses SET inputs = $1::jsonb
        WHERE studio = 'compliance-check' AND document_id IN (SELECT id FROM documents WHERE title LIKE $2)`,
      [JSON.stringify(seeded ? { seeded: "true" } : {}), `%${titlePart}%`],
    );
    if (rowCount === 0) throw new Error(`no compliance check on a document titled like « ${titlePart} »`);
    // A clean slate: the shares a journey left (or an earlier run left) are not the seed's.
    await client.query(
      `DELETE FROM report_grants WHERE analysis_id IN
         (SELECT a.id FROM analyses a JOIN documents d ON d.id = a.document_id WHERE d.title LIKE $1)`,
      [`%${titlePart}%`],
    );
  } finally {
    await client.end();
  }
}

/**
 * The page is hydrated: the locale layout's motion observer sets `data-motion` on <html> from an effect, and « ready » once the page
 * settled. A click or a file given before is lost (a form submits natively, an input has no handler yet), so a journey waits on this
 * state, never on time or on the network.
 */
export const whenHydrated = (page) =>
  expect(page.locator("html"), "the page is hydrated and settled").toHaveAttribute("data-motion", "ready", {
    timeout: 15_000,
  });

/**
 * The same bytes dropped twice by one account are the same file: the page tells « déjà dans votre bibliothèque » and never starts or
 * opens anything by itself (krizaka-internal#3986). The journeys share one seeded account and one database, so a file that must be
 * new is given a mark of its own: a PDF comment after its end (readers ignore it), or a line more at the end of a text.
 */
export const asNewFile = (bytes, { text = false } = {}) =>
  Buffer.concat([
    Buffer.from(bytes),
    Buffer.from(text ? `\n${Date.now()}-${Math.random()}\n` : `\n% journey ${Date.now()}-${Math.random()}\n`),
  ]);

/**
 * Gives a file to the page's drop zone and checks what the upload answered: a refusal or a duplicate is named at once, with its
 * cause, instead of a page that "stays on /app/check" for 60 s. `duplicate: true` is for the journey that drops a file twice on purpose.
 */
export async function dropFile(page, file, { duplicate = false } = {}) {
  const answered = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/documents",
    { timeout: 30_000 },
  );
  await page.locator("input[type=file]").first().setInputFiles(file);
  const response = await answered;
  const body = await response.json().catch(() => ({}));
  expect(response.status(), `the upload is accepted (answered ${response.status()} ${body?.code ?? ""})`).toBeLessThan(
    300,
  );
  expect(
    body?.duplicate === true,
    duplicate
      ? "the file is the one dropped before: the page says so"
      : "a new file: a duplicate of an earlier journey's file opens no report by itself",
  ).toBe(duplicate);
}

/** Signs the persona in through the form, as a person would, and keeps the browser state in `file`. */
export function sessionsFor(browser, workerIndex) {
  return personaSessions({
    dir: join(tmpdir(), "verikora-journeys"),
    worker: workerIndex,
    async signIn(id, file) {
      const who = seededPersona(CAST, id);
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(new URL("/fr/sign-in", BASE).toString());
      await whenHydrated(page);
      await page.locator("input[type=email]").first().fill(who.email);
      await page.locator("input[type=password]").first().fill(who.password);
      await page.locator("form button[type=submit]").first().click();
      await page.waitForURL(/\/app(\/|\?|$)/, { timeout: 60_000 });
      await context.storageState({ path: file });
      await context.close();
    },
  });
}

/** The two screens the journeys run on: the first screen of each is the promise (desktop films, the phone is checked as is). */
export const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
];

/**
 * Showcase mode (SHOWCASE=1, the film of krizaka-internal#2229; same idea as scripts/showcase-web.mjs): a 16:9 frame, the development
 * notice and its version chip hidden, nothing that names an e-mail address or the code name on screen, a pause after each step.
 */
export const SHOWCASE = process.env.SHOWCASE === "1";
const SHOWCASE_VIEWPORT = { width: 1280, height: 720 };
const hideForFilm = () => {
  const style = document.createElement("style");
  style.textContent = "[data-top-chrome],[data-stage]{display:none !important}";
  const hide = () => {
    for (const el of document.querySelectorAll("body *")) {
      if (el.childElementCount !== 0) continue;
      const text = el.textContent ?? "";
      if (/@[a-z0-9.-]+\.[a-z]{2,}|verikora|^\s*dev\b|^\s*dev[\s-]?v?\d/i.test(text)) el.style.visibility = "hidden";
    }
  };
  document.addEventListener("DOMContentLoaded", () => {
    document.head.append(style);
    hide();
    new MutationObserver(hide).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
};

/** A pause so a film reads (showcase mode only; a test run never waits). */
export const beat = (page, ms = 1500) => (SHOWCASE ? page.waitForTimeout(ms) : Promise.resolve());

/** A page of `persona` on `screen`, signed in, at `path`; the desktop one is filmed when the journey says so. */
export async function openAs({ browser, info, persona, screen, journey, videoContextOptions, path }) {
  const state = await sessionsFor(browser, info.workerIndex).stateFor(persona);
  const filmed = screen.name === "desktop" ? videoContextOptions(journey, { dir: info.outputDir }) : {};
  const film = SHOWCASE && filmed.recordVideo;
  const context = await browser.newContext({
    storageState: state,
    viewport: film ? SHOWCASE_VIEWPORT : screen.viewport,
    ...filmed,
    ...(film ? { recordVideo: { ...filmed.recordVideo, size: SHOWCASE_VIEWPORT } } : {}),
  });
  if (SHOWCASE) await context.addInitScript(hideForFilm);
  const page = await context.newPage();
  await page.goto(new URL(path, BASE).toString());
  await whenHydrated(page);
  return page;
}
