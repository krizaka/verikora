import { ACCESS } from "@krizaka/auth";
import { defineContract, text } from "@krizaka/contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { GET } from "./route";

/** What App Platform and the monitors read: a status, the version and who may come in. */
export const healthzContract = defineContract(
  "healthz",
  z.object({ status: z.literal("ok"), version: text(), access: z.enum(ACCESS) }),
);

describe("GET /api/healthz", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("answers 200 with the contract: status ok and a non-empty version", async () => {
    const body = await healthzContract.expect(GET());
    expect(body.status).toBe("ok");
  });

  it("health reports the access", async () => {
    for (const [value, access] of [
      ["invitation", "invitation"],
      ["closed", "closed"],
      ["", "closed"],
    ] as const) {
      vi.stubEnv("APP_ACCESS", value);
      expect((await healthzContract.expect(GET())).access).toBe(access);
    }
  });
});
