// The CI's Sovkora stand-in (scripts/ci-sovkora-stand-in.mjs): the four routes of lib/sovkora.ts, answered from the recorded run, and the
// answer is one lib/sovkora.ts accepts (the `sovkoraRun` schema of @verikora/core) with a report the app reads.
import { readFileSync } from "node:fs";

import { reportOf, sovkoraRun } from "../packages/core/src/index.ts";
import { checkReportOutput } from "../apps/web/lib/report-contract.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createStandIn, serve } from "./ci-sovkora-stand-in.mjs";

let server;
let base;
beforeAll(async () => {
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

const call = async (path, method = "GET") => {
  const res = await fetch(`${base}${path}`, { method });
  return { status: res.status, body: await res.json() };
};

describe("the CI's Sovkora stand-in", () => {
  it("lists the compliance Studio as installed, and installs it", async () => {
    expect((await call("/api/v1/studios/installations")).body).toMatchObject([{ studioKey: "compliance-check" }]);
    expect((await call("/api/v1/studios/compliance-check/installations?locale=en", "POST")).status).toBe(200);
  });

  it("starts a run that finished, with a report the app reads, and gives it back by its id", async () => {
    const started = await call("/api/v1/studios/compliance-check/runs", "POST");
    expect(started.status).toBe(202);
    const run = sovkoraRun.parse(started.body);
    expect(run.status).toBe("SUCCEEDED");
    expect(reportOf("compliance-check", run.outputs)?.findings.length).toBeGreaterThan(0);
    expect((await call(`/api/v1/studios/runs/${run.id}`)).body.id).toBe(run.id);
  });

  it("quotes the document it was given, so the app accepts the report of an invoice (REPORT_CITATION is the refusal it avoids)", async () => {
    const invoice = "Facture 2026-01\nFournisseur : Plomberie Nord inc.\nTotal : 114,98 $ (TPS 5 $, TVQ 9,98 $)";
    const res = await fetch(`${base}/api/v1/studios/compliance-check/runs`, {
      method: "POST",
      body: JSON.stringify({ inputs: { document: invoice, jurisdiction: "QC", ruleset: "qc-invoice" } }),
    });
    const run = sovkoraRun.parse(await res.json());
    const checked = checkReportOutput({
      studio: "compliance-check",
      outputs: run.outputs,
      documentText: invoice,
      refusedWords: [],
    });
    expect(checked).toMatchObject({ ok: true });
    expect(checked.report.findings.some((f) => f.verdict === "FAIL")).toBe(true);
  });

  it("gives every run an id of its own", async () => {
    const a = await call("/api/v1/studios/compliance-check/runs", "POST");
    const b = await call("/api/v1/studios/compliance-check/runs", "POST");
    expect(a.body.id).not.toBe(b.body.id);
  });

  it("refuses what it does not serve: another Studio, an unknown run, an unknown route", async () => {
    expect((await call("/api/v1/studios/document-authenticity/runs", "POST")).status).toBe(404);
    expect((await call("/api/v1/studios/runs/00000000-0000-0000-0000-000000000000")).status).toBe(404);
    expect(createStandIn()("GET", "/elsewhere").status).toBe(404);
  });
});

describe("the journeys' start script", () => {
  const script = readFileSync(new URL("./ci-visual-start.sh", import.meta.url), "utf8");
  it("serves the stand-in and points the app at it, before the app starts", () => {
    const standIn = script.indexOf("scripts/ci-sovkora-stand-in.mjs");
    expect(standIn).toBeGreaterThan(-1);
    expect(script).toContain("export AI_API_URL=http://127.0.0.1:4010");
    expect(standIn).toBeLessThan(script.indexOf("next start"));
  });
  // A stand-in that died or never listened made every check fail with no word of why: its output is kept and its port answers first.
  it("keeps the stand-in's output, shows it on a failure, and waits for its port before the app is built", () => {
    const line = script.split("\n").find((l) => l.includes("node scripts/ci-sovkora-stand-in.mjs"));
    expect(line).toContain("> sovkora-stand-in.log 2>&1");
    const trap = script.indexOf("trap 'tail -100 web-visual.log sovkora-stand-in.log");
    expect(trap).toBeGreaterThan(-1);
    expect(trap).toBeLessThan(script.indexOf(line));
    const ready = script.indexOf('curl -sf "$AI_API_URL/api/v1/studios/installations"');
    expect(ready).toBeGreaterThan(script.indexOf(line));
    expect(ready).toBeLessThan(script.indexOf("pnpm --filter @verikora/web build"));
  });
});
