// The journey of the hydrated first paint (app-home-pending) flaked on a shot that was right: two things moved under it.
//  - the date in words (« Today ») is written by the SERVER's clock, which the browser's frozen clock does not reach, and the masked
//    box takes the width of its text: « vendredi 30 octobre 2026 » (24 letters) one day, « jeudi 29 octobre 2026 » (21) the next;
//  - the account mark swaps its initial for the default picture once the image is decoded: a shot taken a few frames earlier shows the initial.
// Both are settled before the shot, in `ready`, so a day or a slow runner cannot change the capture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it as test } from "vitest";

const read = (name) => readFileSync(new URL(`../apps/web/e2e/visual/${name}`, import.meta.url), "utf8");
const source = read("journeys.visual.mjs");
const seededApp = read("seeded-app.mjs");
const pendingAt = source.indexOf('name: "app-home-pending"');
const pending = pendingAt < 0 ? "" : source.slice(pendingAt, source.indexOf("\n    },", pendingAt));

test("the pending first paint settles the date and the account picture before the shot", () => {
  assert.match(pending, /ready: settleHeaderLive/, "the pending journey must run settleHeaderLive");
  const body = source.slice(source.indexOf("async function settleHeaderLive"));
  assert.match(body, /data-testid="today"/, "waits for the date box (the server froze its text: APP_VISUAL_NOW)");
  assert.match(body, /naturalWidth/, "waits for the account picture to be decoded");
});

test("the dates of the library come from the injected clock: the seed is stamped from APP_VISUAL_NOW, the journey masks nothing (#641)", () => {
  const documents = source.split("\n").find((line) => line.includes('name: "documents"')) ?? "";
  assert.doesNotMatch(
    documents,
    /ready:/,
    "the documents journey does not rewrite its dates: they are already fixed at the source",
  );
  assert.doesNotMatch(
    source + seededApp,
    /addStyleTag|replaceChildren\(/,
    "no width override and no text swap over the page's dates (clock injection, not masking)",
  );
  const start = readFileSync(new URL("./ci-visual-start.sh", import.meta.url), "utf8");
  assert.ok(
    start.indexOf("export APP_VISUAL_NOW=") > 0 &&
      start.indexOf("export APP_VISUAL_NOW=") < start.indexOf("demo-seed/cli.mjs"),
    "the clock is frozen before the cast is seeded",
  );
  const cli = readFileSync(new URL("./demo-seed/cli.mjs", import.meta.url), "utf8");
  assert.match(cli, /APP_VISUAL_NOW/, "the seed reads the frozen clock");
  const seed = readFileSync(new URL("./demo-seed/seed.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(
    seed.slice(seed.indexOf("async function seedInTransaction")),
    /make_interval|created_at, finished_at\)\n\s*SELECT[^\n]*now\(\)/,
    "reports are stamped from the injected clock, not now()",
  );
});

test("the sign-in of the visual run waits for the hydrated form and names the refusal it got", () => {
  const body = seededApp.slice(
    seededApp.indexOf("async function signIn"),
    seededApp.indexOf("/** The report of the seeded lease"),
  );
  assert.match(body, /waitUntil: "networkidle"/, "the form is hydrated before it is filled");
  assert.match(body, /waitForResponse/, "the sign-in answer is read, not guessed from a timeout");
  assert.match(body, /sign-in refused: the app answered/, "a refusal names the status and code");
});

test("the signed-in state survives a worker restart: one sign-in per seeded run, not one per restarted worker (429 RATE_LIMITED, 10 per address per 15 min)", () => {
  const body = seededApp.slice(
    seededApp.indexOf("async function signIn"),
    seededApp.indexOf("/** The report of the seeded lease"),
  );
  assert.match(body, /existsSync\(SESSION_FILE\)/, "a saved state is reused before the form is used");
  assert.match(
    body,
    /renameSync\(draft, SESSION_FILE\)/,
    "the state of the first sign-in is saved whole for the next worker",
  );
  assert.match(
    seededApp,
    /SESSION_FILE = [^\n]*NOW/,
    "the file belongs to the seeded run (the stamp of the seed), never a stale one",
  );
});
