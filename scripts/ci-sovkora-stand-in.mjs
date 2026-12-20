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

/** The stand-in's answers as a pure function of (method, path): `{ status, json }`. Runs are kept in `runs`. */
export function createStandIn(recorded = JSON.parse(readFileSync(RECORDED, "utf8")).run, runs = new Map()) {
  const installation = { studioKey: STUDIO, pinnedVersion: recorded.blueprintVersion };
  const notFound = { status: 404, json: { error: "not found" } };
  return function answer(method, path) {
    const pathname = path.split("?")[0];
    if (method === "GET" && ROUTES.installations.test(pathname)) return { status: 200, json: [installation] };
    const install = ROUTES.install.exec(pathname);
    if (method === "POST" && install) {
      return install[1] === STUDIO ? { status: 200, json: installation } : notFound;
    }
    const start = ROUTES.start.exec(pathname);
    if (method === "POST" && start) {
      if (start[1] !== STUDIO) return notFound;
      const run = { ...recorded, id: randomUUID() };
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
    req.resume();
    const { status, json } = answer(req.method ?? "GET", req.url ?? "/");
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(json));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 4010);
  await serve(port);
  console.log(`sovkora stand-in on http://127.0.0.1:${port}`);
}
