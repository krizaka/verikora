import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { llmsText } from "./seo";

/**
 * The public pages show no internals and no link to the code (founder, 2026-12-24, krizaka-internal#8044): the words, the public
 * content and `llms.txt` name no service, port, runtime or setup command, and no source of the site holds the address of a
 * repository. Built like `public-no-amount.test.ts`. The customer API of `/docs` is a contract, not an internal.
 */
const ROOT = join(import.meta.dirname, "..");
const PUBLIC_CATALOGUES = ["site", "public", "legal", "marketing"];
const SOURCES = ["app", "components", "lib", "messages", "content"];

/** The companies that handle personal information: the legal pages name them with their region (Law 25), no other page does. */
const PROCESSORS = /\b(Stripe|Mailgun|DigitalOcean)\b/i;
const LEGAL = "messages/legal/";

const CODE_LINK = /\bgit(?:hub|lab)\.com\b/i;
/** Our own repositories, in any source of the site (a comment may still cite somebody else's). */
const OUR_CODE = /\bgithub\.com\/(?:krizaka|sovkora)\b/i;
const INTERNALS: Readonly<Record<string, RegExp>> = {
  "a link to the code": CODE_LINK,
  "a service": /\b(PostgreSQL|Postgres|Redis|RabbitMQ|Docker|Kubernetes|App Platform|BFF)\b/i,
  "a port": /\blocalhost\b|\b127\.0\.0\.1\b|:\d{4,5}(?=[/\s.,;)]|$)/i,
  "a runtime": /\b(Node\.js|Next\.js|Spring Boot|Java \d+|Python|Ollama)\b/i,
  "a setup command": /\b(?:npm|pnpm|npx|yarn|corepack|brew|docker|git) (?:install|run|dev|clone|compose|enable|i)\b/i,
};

const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|mjs|json)$/.test(entry.name))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

const strings = (value: unknown, path = ""): [string, string][] => {
  if (typeof value === "string") {
    return [[path, value]];
  }
  return value && typeof value === "object"
    ? Object.entries(value).flatMap(([key, child]) => strings(child, `${path}.${key}`))
    : [];
};

/** The kinds of internals a text of a place shows; a processor is one everywhere but in the legal words. */
function internalKinds(place: string, text: string): string[] {
  const kinds = Object.keys(INTERNALS).filter((kind) => INTERNALS[kind]?.test(text));
  return PROCESSORS.test(text) && !place.startsWith(LEGAL) ? [...kinds, "a processor"] : kinds;
}

/** Every public word, with where it lives: the catalogues, the JSON the pages read, `llms.txt`. */
const publicWords: [string, string][] = [
  ...[
    ...PUBLIC_CATALOGUES.flatMap((dir) => files(`messages/${dir}`)),
    "content/public-footer.json",
    "content/app-videos.json",
  ].flatMap((file) =>
    strings(JSON.parse(read(file))).map(([path, text]): [string, string] => [`${file}${path}`, text]),
  ),
  ["llms.txt", llmsText()],
];

describe("no internals on a public page (krizaka-internal#8044)", () => {
  it.each([
    ["a link to the code", "https://github.com/krizaka/verikora"],
    ["a service", "The database is PostgreSQL."],
    ["a port", "Open http://localhost:3000 in your browser"],
    ["a runtime", "It runs on Node.js"],
    ["a setup command", "Run pnpm install first"],
    ["a processor", "Stripe handles the payment"],
  ])("refuses %s", (kind, text) => {
    expect(internalKinds("messages/site/en.json", text)).toContain(kind);
  });

  it("leaves the processors to the legal pages, and the customer API to /docs", () => {
    expect(internalKinds("messages/legal/en.json", "Stripe handles payment.")).toEqual([]);
    expect(
      internalKinds("messages/marketing/en.json", "Every request carries an API key. Webhooks are signed."),
    ).toEqual([]);
  });

  it("no public word names an internal or the code", () => {
    expect(publicWords.length).toBeGreaterThan(300);
    const shown = publicWords.flatMap(([place, text]) => internalKinds(place, text).map((kind) => `${place}: ${kind}`));
    expect(shown).toEqual([]);

    const linking = SOURCES.flatMap(files).filter((file) => !file.includes(".test.") && OUR_CODE.test(read(file)));
    expect(linking).toEqual([]);
  });
});
