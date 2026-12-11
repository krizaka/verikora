// Verikora#3442 (krizaka-internal): the migrations run as a PRE_DEPLOY job of the dev app; a failing job stops the deploy.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const spec = read("deploy/digitalocean/dev.app.yaml");
const jobBlock = (name) => {
  const start = spec.indexOf(`  - name: ${name}\n`);
  const rest = spec.slice(start + 1);
  const next = rest.search(/^ {2}- name: /m);
  return start < 0 ? "" : next < 0 ? rest : rest.slice(0, next);
};

describe("pre-deploy migration job", () => {
  const job = jobBlock("migrate");
  it("is a PRE_DEPLOY job built from its own Dockerfile", () => {
    expect(job).toContain("kind: PRE_DEPLOY");
    expect(job).toContain("dockerfile_path: deploy/migrate/Dockerfile");
  });
  it("reaches the database directly, with its CA certificate", () => {
    expect(job).toContain("key: DATABASE_DIRECT_URL");
    expect(job).toContain("key: DATABASE_URL");
    expect(job).toContain("key: DATABASE_CA_CERT");
  });
  it("runs the migrate script, which exits 1 on failure (so the deploy stops)", () => {
    expect(read("deploy/migrate/Dockerfile")).toContain("migrate.mjs");
    const script = read("apps/web/scripts/migrate.mts");
    expect(script).toContain("process.exit(1)");
    expect(script).toContain("migrate()");
  });
  it("is exposed as db:migrate", () => {
    expect(read("apps/web/package.json")).toContain('"db:migrate"');
  });
});
