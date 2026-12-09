import assert from "node:assert/strict";
import { test } from "vitest";

import { filmName, themesOf } from "./recording-kit.mjs";

test("a web film is recorded in both themes: the dark one keeps its name, the light one says so, before the language", () => {
  assert.deepEqual(themesOf("both"), ["dark", "light"]);
  assert.equal(filmName("web-binder", "dark", "fr"), "web-binder-fr");
  assert.equal(filmName("web-binder", "light", "fr"), "web-binder-light-fr");
  assert.equal(filmName("web-report", "light", "en"), "web-report-light-en");
});
