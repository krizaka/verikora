// The seeded app as the visual run sees it: where it is, how the persona signs in, how a seeded report is found and when its page is settled.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE = process.env.VISUAL_BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.E2E_EMAIL ?? "eric@demo.verikora.test";
const SECRET = process.env.E2E_PASSWORD ?? "ci-only-demo-password-0123";
// Rows are stamped with the day of the run: dates are masked, and the browser clock is the moment the seed finished.
export const NOW = (() => {
  try {
    return readFileSync(new URL("../../../../.visual-now", import.meta.url), "utf8").trim();
  } catch {
    return undefined;
  }
})();
// Playwright restarts a worker after a failed test and the kit signs in again in each: the app refuses the 11th sign-in of an address in 15 minutes
// (429 RATE_LIMITED, krizaka-internal#6192). The signed-in state is therefore kept in one file per seeded run (the seed's stamp names it).
const SESSION_FILE = join(tmpdir(), `verikora-visual-session-${(NOW ?? "local").replace(/\W/g, "")}.json`);

/** Signs in through the form, as a person would; the session cookie is kept for the signed-in captures. A refusal names what the app answered, never just « timeout ». */
export async function signIn(page) {
  if (existsSync(SESSION_FILE)) {
    await page.context().addCookies(JSON.parse(readFileSync(SESSION_FILE, "utf8")).cookies);
    return;
  }
  await signInThroughForm(page);
  // Two workers may sign in at once: the file appears whole, never half written under the other one's read.
  const draft = `${SESSION_FILE}.${process.pid}`;
  writeFileSync(draft, JSON.stringify(await page.context().storageState()));
  renameSync(draft, SESSION_FILE);
}

async function signInThroughForm(page) {
  await page.goto(new URL("/fr/sign-in", BASE).toString(), { waitUntil: "networkidle" });
  await page.locator("input[type=email]").first().fill(EMAIL);
  await page.locator("input[type=password]").first().fill(SECRET);
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/sign-in", { timeout: 30_000 });
  await page.locator("form button[type=submit]").first().click();
  const { status, code } = await answer.then(
    async (r) => ({ status: r.status(), code: (await r.json().catch(() => ({})))?.code ?? "" }),
    () => ({ status: 0, code: "NO_REQUEST" }),
  );
  if (status !== 200) throw new Error(`sign-in refused: the app answered ${status} ${code} at ${page.url()}`);
  await page.waitForURL(/\/app(\/|\?|$)/, { timeout: 60_000 });
}

/** The report of the seeded lease whose title holds `words` (Section G on the lease without notice, art. 1904 on the one with illegal clauses; verikora#104). */
export const reportTitled =
  (words) =>
  async (page, { origin }) => {
    await page.goto(new URL("/fr/app/documents", origin).toString());
    const href = await page.locator('a[href*="/app/documents/"]', { hasText: words }).first().getAttribute("href");
    const id = href?.match(/\/app\/documents\/([^/?#]+)/)?.[1];
    if (!id) throw new Error(`no seeded document titled « ${words} »: is the cast seeded?`);
    return `/fr/app/documents/${id}/rapport`;
  };

export const NO_TAL_NOTICE = "avis du TAL absent";
export const ILLEGAL_CLAUSE = "clause illégale";

/** Streaming settled: React sends a late part of the page in a hidden `S:` container and moves it into place in a script it may delay by up to 2.3 s; until then the same ids are in the page twice (the report journeys saw `#finding-TS-P-001`, `#rent-share-rent` twice, #635). */
export async function settleStream(page) {
  await page.waitForFunction(() => !document.querySelector('[hidden][id^="S:"]'));
}
