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

describe("a spec with a backup job declares where the backups go (krizaka-internal#5235)", () => {
  it("the dev spec declares a backup job and every destination key on the web service", () => {
    expect(/^\s*- name: backup\s*$/m.test(spec.split(/^jobs:/m)[1] ?? "")).toBe(true);
    expect(missingDestination(spec)).toEqual([]);
  });

  it("fails when a backup job has no destination on the web service", () => {
    const withoutBucket = spec.replace(/^.*key: BACKUP_S3_BUCKET.*\n/m, "");
    expect(missingDestination(withoutBucket)).toEqual(["BACKUP_S3_BUCKET"]);
  });

  it("asks nothing of a spec with no backup job", () => {
    expect(missingDestination("services:\n  - name: web\njobs:\n  - name: migrate\n")).toEqual([]);
  });

  it("keeps the credentials as secrets, never values in git", () => {
    for (const key of ["BACKUP_S3_ACCESS_KEY_ID", "BACKUP_S3_SECRET_ACCESS_KEY"]) {
      const line = spec.split("\n").find((l) => l.includes(`key: ${key},`));
      expect(line, `${key} is declared`).toMatch(new RegExp(String.raw`type: SECRET, value: "__${key}__"`));
    }
  });

  it("the disaster recovery doc says the destination comes from the deploy environment", () => {
    for (const key of DESTINATION_KEYS) {
      expect(recovery).toContain(key);
    }
    expect(recovery).toMatch(/declares that bucket as the default for « backups »/);
  });
});
