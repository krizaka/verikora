import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, it } from "vitest";

// Bug krizaka-internal#5359: the schema-drift image did not copy the privacy register its bundle imports. The guard is the
// deploy-images workflow (builds every image); these tests hold what can be held without Docker.
const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const dockerfiles = readdirSync(new URL("../deploy", import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => existsSync(new URL(`../deploy/${name}/Dockerfile`, import.meta.url)));

describe("the deploy images", () => {
  it("schema-drift copies the privacy register the bundled lib/privacy/transfers.ts imports", () => {
    assert.match(read("apps/web/lib/privacy/transfers.ts"), /docs\/privacy\/transfers\.json/);
    assert.match(read("deploy/schema-drift/Dockerfile"), /^COPY docs\/privacy\/transfers\.json /m);
  });

  it("every deploy/*/Dockerfile is built by the deploy-images workflow", () => {
    const workflow = read(".github/workflows/deploy-images.yml");
    for (const name of dockerfiles) {
      assert.match(workflow, new RegExp(`image: \\[[^\\]]*\\b${name}\\b`), `${name} is not in the matrix`);
    }
    execFileSync("bash", [new URL("./check-deploy-images-matrix.sh", import.meta.url).pathname]);
  });
});
