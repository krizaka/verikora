import { describe, expect, it } from "vitest";

import { assertProductionEnv, consoleAllowedIps, engineKey, envSchema, productionProblems, readEnv } from "./env";
import type { TransferRegister } from "./privacy/transfers";
import { generateSigningKeyBase64 } from "./report-key";

const STATED: TransferRegister = { entries: [] };

const PROD = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://verikora_db:x@db.example:25060/verikora_db?sslmode=require",
  DATABASE_CA_CERT: "-----BEGIN CERTIFICATE-----",
  AUTH_SESSION_SECRET: "a".repeat(40),
  AI_API_KEY: "oz_live_key",
  AI_API_URL: "https://engine.example.test/edge",
  APP_REPORT_SIGNING_KEY: generateSigningKeyBase64(),
  MEDIA_DOCUMENTS_TENANT: "verikora-prod",
};

describe("env", () => {
  it("has no switch that re-opens public verification (ADR-0002): only a member with a grant verifies", () => {
    expect(Object.keys(envSchema.shape)).not.toContain("APP_PUBLIC_ACTIONS");
  });

  it("holds no price and no included volume: they are the price catalogue's (ADR-009, verikora#367)", () => {
    for (const gone of ["PAYMENTS_PRICE_KEY_AUDIT", "PAYMENTS_PRICE_KEY_PRO", "APP_FAIR_USE_AUDITS_PER_MONTH"])
      expect(Object.keys(envSchema.shape)).not.toContain(gone);
  });

  it("declares the demo seed credentials under the app context", () => {
    expect(
      readEnv({ APP_DEMO_ACCOUNT_EMAIL: "demo@example.test", APP_DEMO_ACCOUNT_PASSWORD: "long-enough-password" }),
    ).toMatchObject({
      APP_DEMO_ACCOUNT_EMAIL: "demo@example.test",
      APP_DEMO_ACCOUNT_PASSWORD: "long-enough-password",
    });
  });

  it("closes sign-up unless AUTH_SIGNUP_ENABLED is exactly true", () => {
    expect(readEnv({}).AUTH_SIGNUP_ENABLED).toBe(false);
    expect(readEnv({ AUTH_SIGNUP_ENABLED: "yes" }).AUTH_SIGNUP_ENABLED).toBe(false);
    expect(readEnv({ AUTH_SIGNUP_ENABLED: "TRUE" }).AUTH_SIGNUP_ENABLED).toBe(true);
  });

  it("runs the analyses on Sovkora only", () => {
    expect(readEnv({}).AI_PROVIDER).toBe("sovkora");
    expect(() => readEnv({ AI_PROVIDER: "openai" })).toThrow();
    expect(readEnv({}).AI_API_URL).toBe("https://dev.sovkora.com/edge");
  });

  it("refuses a production start without its secrets, naming them, never showing them", () => {
    expect(() => assertProductionEnv(PROD, STATED)).not.toThrow();
    const problems = productionProblems(
      { NODE_ENV: "production", AI_API_KEY: "sk-not-sovkora", DATABASE_URL: PROD.DATABASE_URL },
      STATED,
    );
    expect(problems).toEqual([
      "AUTH_SESSION_SECRET must be at least 32 characters",
      "AI_API_KEY must be an Sovkora key (oz_…)",
      "APP_REPORT_SIGNING_KEY is not set",
      "MEDIA_DOCUMENTS_TENANT is not set (the installation's tenant id, e.g. verikora-prod)",
      "DATABASE_CA_CERT is required for a TLS database",
    ]);
    expect(problems.join(" ")).not.toContain("sk-not-sovkora");
    expect(productionProblems({})).toEqual([]);
  });

  it("refuses a production start without a usable report signing key, never showing it", () => {
    expect(productionProblems({ ...PROD, APP_REPORT_SIGNING_KEY: undefined }, STATED)).toEqual([
      "APP_REPORT_SIGNING_KEY is not set",
    ]);
    const problems = productionProblems({ ...PROD, APP_REPORT_SIGNING_KEY: "garbage-SECRETVALUE" }, STATED);
    expect(problems).toEqual(["APP_REPORT_SIGNING_KEY is not a base64 PKCS#8 private key"]);
    expect(problems.join(" ")).not.toContain("SECRETVALUE");
  });

  it("lets nobody into the administration in production without an allow-list", () => {
    expect(consoleAllowedIps({ NODE_ENV: "production" })).toEqual([]);
    expect(consoleAllowedIps({ NODE_ENV: "production", AUTH_ALLOWED_IPS: "203.0.113.7, 198.51.100.2" })).toEqual([
      "203.0.113.7",
      "198.51.100.2",
    ]);
    expect(consoleAllowedIps({ NODE_ENV: "development" })).toBeNull();
  });

  it("refuses a production start while a transfer it uses is not stated, naming it; dev is unaffected", () => {
    const register: TransferRegister = {
      entries: [
        { id: "kept", env: ["DATABASE_URL"], where: "Toronto", retention: "30 days", agreement: "DPA 2026-11-01" },
        { id: "mail", env: ["MAIL_API_KEY"], where: "The provider's; not stated", retention: "", agreement: null },
        { id: "payments", env: ["PAYMENTS_PROVIDER"], where: null, retention: null, agreement: null },
      ],
    };
    const mailing = { ...PROD, APP_ENVIRONMENT: "prod", MAIL_API_KEY: "key" };
    expect(productionProblems(mailing, register)).toEqual([
      'transfer "mail" is used in production but its where, retention, agreement is not stated (docs/privacy/transfers.json)',
    ]);
    expect(() => assertProductionEnv(mailing, register)).toThrow(/transfer "mail"/);
    expect(productionProblems({ ...mailing, NODE_ENV: "development" }, register)).toEqual([]);
    expect(productionProblems({ ...mailing, APP_ENVIRONMENT: "dev" }, register)).toEqual([]);
  });

  it("refuses a production start with the register as shipped until its open lines are filled", () => {
    expect(
      productionProblems({ ...PROD, APP_ENVIRONMENT: "prod" }).some((p) => p.includes('transfer "engine-model"')),
    ).toBe(true);
  });

  const CLOSED = {
    NODE_ENV: "production",
    APP_ENVIRONMENT: "prod",
    APP_ACCESS: "closed",
    APP_PUBLIC_URL: "https://www.verikora.com",
    APP_SEARCH_INDEXING: "on",
  };

  it("a closed prod needs no database and no secret", () => {
    expect(productionProblems(CLOSED)).toEqual([]);
    expect(() => assertProductionEnv(CLOSED)).not.toThrow();
  });

  it.each([
    ["prod", "DATABASE_URL"],
    ["prod", "DATABASE_DIRECT_URL"],
    [undefined, "DATABASE_URL"],
  ])("a closed deployment (%s) given %s needs every key of one that holds data", (stage, key) => {
    const problems = productionProblems({ ...CLOSED, APP_ENVIRONMENT: stage, [key]: PROD.DATABASE_URL }, STATED);
    expect(problems).toEqual(
      expect.arrayContaining([
        "AUTH_SESSION_SECRET must be at least 32 characters",
        "APP_REPORT_SIGNING_KEY is not set",
        "MEDIA_DOCUMENTS_TENANT is not set (the installation's tenant id, e.g. verikora-prod)",
      ]),
    );
  });

  it("a deployment that says who may come in says which stage it is", () => {
    expect(productionProblems({ ...CLOSED, APP_ENVIRONMENT: undefined })).toEqual([
      "APP_ENVIRONMENT is not set (dev or prod)",
    ]);
  });

  it("a closed prod that is given a key still answers for where its data goes", () => {
    expect(productionProblems({ ...CLOSED, MAIL_API_KEY: "key" }).join()).toContain('transfer "mail"');
  });

  it("an open prod still needs its database and its keys", () => {
    const missing = [
      "DATABASE_URL is not set",
      "AUTH_SESSION_SECRET must be at least 32 characters",
      "AI_API_KEY must be an Sovkora key (oz_…)",
      "AI_API_URL must name the production engine: it is not set, or it is a development address",
      "APP_REPORT_SIGNING_KEY is not set",
      "MEDIA_DOCUMENTS_TENANT is not set (the installation's tenant id, e.g. verikora-prod)",
    ];
    // Without APP_ACCESS the boot asks for everything too: forgetting it never lets a half-configured server start.
    for (const access of ["invitation", "open", undefined])
      expect(productionProblems({ ...CLOSED, APP_ACCESS: access }, STATED), access).toEqual(missing);
  });

  it("an access that does not exist is refused, never read as another", () => {
    expect(() => readEnv({ APP_ACCESS: "close" })).toThrow();
  });

  it("the AI key follows the provider", () => {
    const keyless = { ...PROD, AI_API_KEY: undefined };
    expect(productionProblems({ ...keyless, AI_PROVIDER: "none" }, STATED)).toEqual([]);
    expect(productionProblems({ ...keyless, AI_PROVIDER: "sovkora" }, STATED)).toEqual([
      "AI_API_KEY must be an Sovkora key (oz_…)",
    ]);
    expect(engineKey(readEnv({ ...PROD, AI_PROVIDER: "none" }))).toBeUndefined();
    expect(engineKey(readEnv(PROD))).toBe("oz_live_key");
  });

  it("an open prod never falls back to the dev engine", () => {
    const open = { ...PROD, APP_ENVIRONMENT: "prod", APP_ACCESS: "invitation" };
    expect(productionProblems(open, STATED)).toEqual([]);
    for (const url of [undefined, "https://dev.sovkora.com/edge"])
      expect(productionProblems({ ...open, AI_API_URL: url }, STATED).join()).toContain("AI_API_URL");
    expect(productionProblems({ ...CLOSED, AI_API_URL: undefined })).toEqual([]);
  });
});
