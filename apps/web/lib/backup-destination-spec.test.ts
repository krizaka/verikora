import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = join(__dirname, "../../..");
const spec = readFileSync(join(root, "deploy/digitalocean/dev.app.yaml"), "utf8");
const recovery = readFileSync(join(root, "docs/DISASTER_RECOVERY.md"), "utf8");

/** What the web start needs to declare the « backups » destination by itself (`bootstrapBackups`). */
const DESTINATION_KEYS = [
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_REGION",
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

/** The destination keys missing from the `web` service when the spec declares a `backup` job; empty when there is no such job. */
function missingDestination(appSpec: string): string[] {
  const [web = "", jobs = ""] = appSpec.split(/^jobs:/m);
  if (!/^\s*- name: backup\s*$/m.test(jobs)) {
    return [];
  }
  return DESTINATION_KEYS.filter((key) => !new RegExp(String.raw`key:\s*${key}\b`).test(web));
}

/** A spec that backs up, as production will write it. */
const withBackup = [
  "services:",
  "  - name: web",
  "    envs:",
  ...DESTINATION_KEYS.map((key) => `      - { key: ${key}, scope: RUN_TIME, type: SECRET, value: "__${key}__" }`),
  "jobs:",
  "  - name: backup",
  "",
].join("\n");

/** The secrets a spec's jobs read and its web service holds too: a job new to the live app can only take them from the web. */
function sharedSecrets(appSpec: string): string[] {
  const [web = "", jobs = ""] = appSpec.split(/^jobs:/m);
  const secrets = (text: string) => [...text.matchAll(/key:\s*(\w+),[^}\n]*type:\s*SECRET/g)].map((m) => m[1]!);
  const ofTheWeb = new Set(secrets(web));
  return [...new Set(secrets(jobs))].filter((key) => ofTheWeb.has(key));
}

describe("dev has no backup job of ours (krizaka-internal#5235)", () => {
  it("the dev spec declares no backup job and no destination, and keeps its two other jobs", () => {
    const jobs = spec.split(/^jobs:/m)[1] ?? "";
    expect([...jobs.matchAll(/^ {2}- name: (\S+)$/gm)].map((m) => m[1])).toEqual(["migrate", "schema-drift"]);
    expect(spec).not.toMatch(/key:\s*BACKUP_/);
  });

  it("every secret the dev jobs share with the web service is shared at the apply", () => {
    const workflow = readFileSync(join(root, ".github/workflows/deploy-spec-apply.yml"), "utf8");
    const shared = /^\s*SHARE: (\S+)$/m.exec(workflow)?.[1]?.split(",") ?? [];
    expect(sharedSecrets(spec)).toContain("DATABASE_DIRECT_URL");
    expect(sharedSecrets(spec).filter((key) => !shared.includes(key))).toEqual([]);
  });

  it("the disaster recovery doc says what copies dev has, and that our own job comes with production", () => {
    expect(recovery).toContain("Dev has the provider's daily copies of its database cluster only");
    expect(recovery).toContain("Our own nightly job comes with production");
  });
});

describe("a spec with a backup job declares where the backups go (krizaka-internal#5235)", () => {
  it("passes when the web service has every destination key", () => {
    expect(missingDestination(withBackup)).toEqual([]);
  });

  it.each(DESTINATION_KEYS)("fails when a backup job has no %s on the web service", (key) => {
    expect(missingDestination(withBackup.replace(new RegExp(`^.*key: ${key}.*\n`, "m"), ""))).toEqual([key]);
  });

  it("asks nothing of a spec with no backup job", () => {
    expect(missingDestination("services:\n  - name: web\njobs:\n  - name: migrate\n")).toEqual([]);
  });

  it("the disaster recovery doc says the destination comes from the deploy environment", () => {
    for (const key of DESTINATION_KEYS) {
      expect(recovery).toContain(key);
    }
    expect(recovery).toMatch(/declares that bucket as the default for « backups »/);
  });
});
