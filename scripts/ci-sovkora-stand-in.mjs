#!/usr/bin/env node
// A local stand-in for Sovkora's edge, for the CI's journeys (scripts/ci-visual-start.sh): the CI holds no Sovkora key, so a check was
// refused (`SOVKORA_KEY`) and no report ever opened. It answers the four routes lib/sovkora.ts calls and replays the recorded compliance run
// of apps/web/content/recorded-runs (what Sovkora really returned), whatever the document. It judges nothing and holds no key: dev data only.
//
//   node scripts/ci-sovkora-stand-in.mjs [port]      (default 4010, loopback only)
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const RECORDED = new URL("../apps/web/content/recorded-runs/landlord.json", import.meta.url);
const STUDIO = "compliance-check";
const ROUTES = {
  installations: /^\/api\/v1\/studios\/installations$/,
  install: /^\/api\/v1\/studios\/([A-Za-z0-9-]+)\/installations$/,
  start: /^\/api\/v1\/studios\/([A-Za-z0-9-]+)\/runs$/,
  run: /^\/api\/v1\/studios\/runs\/([0-9a-f-]{36})$/i,
};

const PASSAGE_CHARS = 40;

/**
 * The recorded run quotes a lease; the app refuses a report whose quotes are not passages of the document it was given
 * (REPORT_CITATION), so a drop of an invoice got no report at all. Each quote is re-pointed to the opening passage of the submitted
 * text, with its span: what the stand-in replays is the recorded verdicts, never the recorded document.
 */
export function groundedIn(run, text) {
  const start = text.search(/\S/);
  if (start < 0) return run;
  const quote = text.slice(start, start + PASSAGE_CHARS).trimEnd();
  const span = { start, end: start + quote.length, quote };
  const ground = (node) => {
    if (Array.isArray(node)) return node.map(ground);
    if (!node || typeof node !== "object") return node;
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === "evidenceSpan" && v ? span : ground(v)]));
  };
  return {
    ...run,
    outputs: run.outputs.map((o) =>
      o.key === "report" && typeof o.value === "string"
        ? { ...o, value: JSON.stringify(ground(JSON.parse(o.value))) }
        : o,
    ),
  };
}

/** The document a start request carries (`{ inputs: { document } }`), or "" when the body holds none. */
const documentOf = (body) => {
  try {
    const document = JSON.parse(body)?.inputs?.document;
    return typeof document === "string" ? document : "";
  } catch {
    return "";
  }
};

/** The stand-in's answers as a pure function of (method, path, body): `{ status, json }`. Runs are kept in `runs`. */
export function createStandIn(recorded = JSON.parse(readFileSync(RECORDED, "utf8")).run, runs = new Map()) {
  const installation = { studioKey: STUDIO, pinnedVersion: recorded.blueprintVersion };
  const notFound = { status: 404, json: { error: "not found" } };
  return function answer(method, path, body = "") {
    const pathname = path.split("?")[0];
    if (method === "GET" && ROUTES.installations.test(pathname)) return { status: 200, json: [installation] };
    const install = ROUTES.install.exec(pathname);
    if (method === "POST" && install) {
      return install[1] === STUDIO ? { status: 200, json: installation } : notFound;
    }
    const start = ROUTES.start.exec(pathname);
    if (method === "POST" && start) {
      if (start[1] !== STUDIO) return notFound;
      const run = { ...groundedIn(recorded, documentOf(body)), id: randomUUID() };
      runs.set(run.id, run);
      return { status: 202, json: run };
    }
    const found = ROUTES.run.exec(pathname);
    if (method === "GET" && found) {
      const run = runs.get(found[1]);
      return run ? { status: 200, json: run } : notFound;
    }
    return notFound;
  };
}

/** Listens on the loopback only: the stand-in is never reachable from outside the job. */
export function serve(port, answer = createStandIn()) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const { status, json } = answer(req.method ?? "GET", req.url ?? "/", Buffer.concat(chunks).toString("utf8"));
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 4010);
  await serve(port);
  console.log(`sovkora stand-in on http://127.0.0.1:${port}`);
}
