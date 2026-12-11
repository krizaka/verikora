// The pure parts of the Mac journey (verikora#636, ADR-017): where the app keeps its folder scope, what a pre-granted scope
// looks like, and the small W3C client of the embedded WebDriver (tauri-plugin-webdriver, 127.0.0.1:4445). No dependency.
import { dirname, join } from "node:path";

import { CAST_MEMBER } from "./demo-seed/cast.mjs";

export const IDENTIFIER = "com.krizaka.verikora.desktop";
export const WEBDRIVER = "http://127.0.0.1:4445";
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

/** Where the kit (krizaka-tauri-kit `ScopeStore`) persists the granted folders on a Mac. */
export const scopeFile = (home) => join(home, "Library", "Application Support", IDENTIFIER, "scope.json");

/** The scope the kit loads: `{"roots":[…]}`. It drops a root that is gone or not grantable (the home, `/`, `/tmp`, `/var`). */
export const scopeJson = (roots) => `${JSON.stringify({ roots }, null, 2)}\n`;

/** Where `@krizaka/ui`'s ThemeProvider keeps the chosen mode (`light`, `dark` or `system`) in the page's storage. */
export const THEME_KEY = "kz-theme";

/** Where the app keeps the language the person chose (`apps/desktop/src/i18n`); the journey sets it the way the language menu does. */
export const LOCALE_KEY = "verikora.locale";

/** The languages and themes a clip is filmed in (verikora#3974): one clip per pair, as the web clips are. */
export const JOURNEY_LOCALES = ["fr", "en"];
export const JOURNEY_THEMES = ["dark", "light"];

/** A command-line choice from a closed set (the default when absent); a value outside the set is an error naming the set. */
export function pickChoice(name, value, allowed, fallback) {
  if (value === undefined) return fallback;
  if (!allowed.includes(value)) throw new Error(`--${name} "${value}" is not one of ${allowed.join(", ")}`);
  return value;
}

/** The flow of the clip, as the download page reads it (`library-light-fr`: the theme and the language are in its name). */
export const clipFlow = ({ locale, theme }) => `library${theme === "light" ? "-light" : ""}-${locale}`;

/** What a person calls the folder of their leases, in the language of the clip. */
const DEMO_FOLDER_NAMES = { fr: "Baux", en: "Leases" };

/** The cast's member, the persona the clips sign in as: on the CI runner the demo folder lives in that persona's own home. */
export const DEMO_USER = CAST_MEMBER.id;

/**
 * Where the demo folder lives. On the CI runner it is in the persona's own home, next to the runner's (`/Users/eric/Baux`; the
 * action makes it), named like a person's own, so the library shows neither the runner's home nor its work path
 * (`/Users/runner/...`, verikora#3974); the runner is thrown away after the run. Anywhere else (a person's Mac) it stays out of
 * the home: the runner's temp, else the Krizaka workspace's `tmp/`.
 */
export function demoFolderPath({ env, home, locale }) {
  const name = DEMO_FOLDER_NAMES[locale];
  if (env.GITHUB_ACTIONS === "true") return join(dirname(home), DEMO_USER, name);
  return join(env.RUNNER_TEMP ?? join(env.KRIZAKA_WORKSPACE ?? join(home, "krizaka-workspace"), "tmp"), name);
}

/** Fails a filmed screen whose text shows the home of the machine that ran it (verikora#3974): no clip is made of it. */
export function assertNoMachinePath(text, { home, screen }) {
  if (text.includes(`${home}/`) || text.split(/\s/).includes(home))
    throw new Error(`the film of "${screen}" shows the machine's home (${home}): not published`);
}

/** Fails a screen that is not in the language and the theme the clip is named after: no clip is made of it. `seen` is `{ lang, light }`. */
export function assertScreensIn({ locale, theme }, seen, screen) {
  if (seen.lang !== locale) throw new Error(`the screen "${screen}" is in ${seen.lang}, the clip is ${locale}`);
  const seenTheme = seen.light ? "light" : "dark";
  if (seenTheme !== theme) throw new Error(`the screen "${screen}" is ${seenTheme}, the clip is ${theme}`);
}

/** The route of a folder in the app (`#/library/<folder>`), the same as the library's links. */
export const libraryHash = (folder) => `#/library/${encodeURIComponent(folder)}`;

/** The id inside a W3C element reference. */
export const elementId = (reference) => reference?.[ELEMENT] ?? reference?.ELEMENT;

/** A client of the WebDriver server inside the app: sessions, elements, scripts, screenshots. */
export function client(base = WEBDRIVER, fetchImpl = fetch) {
  const call = async (method, path, body) => {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok)
      throw new Error(`webdriver ${method} ${path}: HTTP ${res.status} ${json?.value?.message ?? ""}`.trim());
    return json.value;
  };
  return {
    async start() {
      const session = await call("POST", "/session", { capabilities: { alwaysMatch: {} } });
      const sid = session.sessionId;
      const at = (path) => `/session/${sid}${path}`;
      return {
        sid,
        find: async (css) => elementId(await call("POST", at("/element"), { using: "css selector", value: css })),
        exists: async (css) => (await call("POST", at("/elements"), { using: "css selector", value: css })).length > 0,
        click: (id) => call("POST", at(`/element/${id}/click`), {}),
        type: (id, text) => call("POST", at(`/element/${id}/value`), { text }),
        run: (script, ...args) => call("POST", at("/execute/sync"), { script, args }),
        hash: () => call("POST", at("/execute/sync"), { script: "return window.location.hash", args: [] }),
        screenshot: () => call("GET", at("/screenshot")),
        rect: () => call("GET", at("/window/rect")),
        quit: () => call("DELETE", `/session/${sid}`),
      };
    },
  };
}

/** Waits until `check` answers truthy, polling; the error names what was awaited (a stable sentence for the log). */
export async function until(
  what,
  check,
  { timeoutMs, everyMs = 500, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {},
) {
  const deadline = now() + timeoutMs;
  let last;
  for (;;) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    const cause = last ? ` (${last.message})` : "";
    if (now() >= deadline) throw new Error(`timed out waiting for ${what}${cause}`);
    await sleep(everyMs);
  }
}
