import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { productionProblems, readEnv } from "./env";
import { generateSigningKeyBase64 } from "./report-key";

// A deployment whose container refuses to boot fails its health check and is rolled back (krizaka-internal#3878: eleven deployments
// of dev.verikora.com, `MEDIA_DOCUMENTS_TENANT is not set`). This builds the env the web service of each spec gives the container
// — a SECRET's `__NAME__` placeholder replaced by a value of the shape the boot wants — and asserts the boot accepts it.
const specsDir = join(__dirname, "../../../deploy/digitalocean");
const SIGNING_KEY = generateSigningKeyBase64();

/** A valid-shaped stand-in for a secret the spec only names (`__NAME__`). */
const placeholder = (key: string): string => {
  if (key === "AI_API_KEY") {
    return "oz_placeholder";
  }
  if (key === "APP_REPORT_SIGNING_KEY") {
    return SIGNING_KEY;
  }
  return "x".repeat(40);
};

/** The `web` service's own envs (the text before `jobs:`): the key and value of each flow-style entry, single or multi-line. */
function webEnv(spec: string): Record<string, string> {
  const web = spec.split(/^jobs:/m)[0]!;
  const out: Record<string, string> = {};
  for (const m of web.matchAll(/^\s*- \{([^}]*)\}/gms)) {
    const key = /key:\s*([A-Z0-9_]+)/.exec(m[1]!)?.[1];
    const value = /value:\s*"?([^",}\s]*)"?/.exec(m[1]!)?.[1] ?? "";
    if (key) {
      out[key] = /^__[A-Z0-9_]+__$/.test(value) ? placeholder(key) : value;
    }
  }
  return out;
}

const specs = readdirSync(specsDir).filter((name) => name.endsWith(".app.yaml"));
const readSpec = (name: string): string => readFileSync(join(specsDir, name), "utf8");
/** The specs that run the web container; a static site (www.app.yaml, krizaka-internal#4624) boots nothing. */
const serviceSpecs = specs.filter((name) => /^services:/m.test(readSpec(name)));

describe("the DigitalOcean specs give the container every key its boot requires", () => {
  it("finds the specs", () => {
    expect(serviceSpecs).toContain("dev.app.yaml");
  });

  it("skips no spec silently: one without a service is a static site", () => {
    for (const name of specs.filter((n) => !serviceSpecs.includes(n))) {
      expect(readSpec(name), name).toMatch(/^static_sites:/m);
    }
  });

  it.each(serviceSpecs)("%s: productionProblems is empty for the web service's env", (name) => {
    const env = { ...webEnv(readSpec(name)), NODE_ENV: "production" };
    expect(productionProblems(env)).toEqual([]);
  });

  it("only the commit is read at build and no secret reaches the build", () => {
    for (const name of specs) {
      const entries = [...readSpec(name).matchAll(/- \{([^}]*)\}/gs)].map((m) => m[1]!);
      // An entry with no scope reaches the build too: the platform's default is both.
      const built = entries.filter((entry) => !/scope:\s*RUN_TIME/.test(entry));
      expect(
        built.map((entry) => /key:\s*([A-Z0-9_]+)/.exec(entry)?.[1]).filter((key) => key !== "APP_COMMIT_SHA"),
        name,
      ).toEqual([]);
      expect(
        built.filter((entry) => /type:\s*SECRET/.test(entry)),
        name,
      ).toEqual([]);
    }
  });

  it("the dev spec opens by invitation, and the retired flag can only say closed", () => {
    const entries = [...readSpec("dev.app.yaml").matchAll(/- \{([^}]*)\}/gs)].map((m) => m[1]!);
    const access = entries.filter((entry) => /key:\s*APP_ACCESS\b/.test(entry));
    expect(access).toHaveLength(1);
    expect(access[0]).toMatch(/scope:\s*RUN_TIME/);
    expect(access[0]).toMatch(/value:\s*"invitation"/);
    // Nothing reads it any more; it leaves the file when the apply can drop a live variable (it refuses the whole file otherwise).
    expect(webEnv(readSpec("dev.app.yaml")).AUTH_SIGNUP_ENABLED).toBe("false");
  });

  it("refuses a spec that forgets the tenant (the test sees what #3878 was)", () => {
    const { MEDIA_DOCUMENTS_TENANT: _omitted, ...without } = webEnv(readSpec("dev.app.yaml"));
    expect(productionProblems({ ...without, NODE_ENV: "production" }).join()).toContain("MEDIA_DOCUMENTS_TENANT");
  });
});
