import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

import { BEATS, SPEECH_WORDS_PER_MINUTE, WORDS } from "./lib/landlord-demo-words.mjs";

const source = readFileSync(new URL("./record-landlord-demo.mjs", import.meta.url), "utf8");

test("every beat is said in English and in French, and the script marks each one", () => {
  const marked = [...source.matchAll(/take\.beat\("(\w+)"\)/g)].map((m) => m[1]);
  for (const beat of BEATS) {
    assert.ok(marked.includes(beat), `the script marks beat ${beat}`);
    assert.ok(WORDS[beat]?.en?.length >= 40, `${beat} in English`);
    assert.ok(WORDS[beat]?.fr?.length >= 40, `${beat} in French`);
  }
  assert.deepEqual(Object.keys(WORDS).sort(), [...BEATS].sort(), "no words without a beat");
});

test("the reading lasts about three minutes in both languages", () => {
  for (const locale of ["en", "fr"]) {
    const words = BEATS.reduce((n, b) => n + WORDS[b][locale].split(/\s+/).length, 0);
    const seconds = (words / SPEECH_WORDS_PER_MINUTE[locale]) * 60;
    assert.ok(seconds >= 150 && seconds <= 195, `${locale}: ${Math.round(seconds)} s of speech`);
  }
});

test("it reads the lease alone, from the landlord's side, with the article cited", () => {
  assert.match(source, /demo-landlord/);
  assert.match(source, /Pour le locateur|landlord/i);
  assert.match(WORDS.citation.en, /1899/);
  assert.match(WORDS.citation.en, /1904/);
  assert.doesNotMatch(source, /candidat|villeray|pay stub|bank statement/i);
});

test("it never gives a legal verdict: a lawyer is named", () => {
  assert.match(WORDS.outro.en, /lawyer/i);
  assert.match(WORDS.outro.fr, /avocat/i);
});

test("credentials stay in the environment, never in the file or the output", () => {
  assert.match(source, /requiredEnv\("E2E_DEMO_PASSWORD"\)/);
  assert.doesNotMatch(source, /password:\s*["'`][^"'`]{6,}["'`]/i);
  assert.doesNotMatch(source, /console\.log\([^)]*password/i);
});

test("the take writes the English and the French captions", () => {
  assert.match(source, /locales|\["en", "fr"\]/);
});
