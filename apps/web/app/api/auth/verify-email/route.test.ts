import { beforeEach, describe, expect, it, vi } from "vitest";

const opening = vi.hoisted(() => ({
  result: "VERIFIED",
  calls: [] as unknown[][],
  redeem: null as Error | null,
  audited: [] as { action: string; detail?: unknown }[],
}));
vi.mock("@/lib/signup", async (original) => ({
  ...(await original<typeof import("@/lib/signup")>()),
  verifyEmail: async (...args: unknown[]) => {
    opening.calls.push(args);
    await (args[0] as { redeemPilot: (id: string, code: string) => Promise<void> }).redeemPilot("account", "PILOT");
    return opening.result;
  },
}));
vi.mock("@/lib/coupons/pilot", () => ({
  redeemCreditCode: async () => {
    if (opening.redeem) {
      throw opening.redeem;
    }
  },
}));
vi.mock("@/lib/audit", () => ({ audit: async (entry: { action: string }) => void opening.audited.push(entry) }));
vi.mock("@/lib/settings/guards", () => ({ assertOpen: async () => undefined }));
vi.mock("@/lib/db", () => ({ query: async () => [], transaction: async () => undefined }));

import { refuse } from "@/lib/http";

import { POST } from "./route";

const TOKEN = `yv1.${"A".repeat(43)}`;
const body = { password: "correct horse battery staple", locale: "fr", acceptTerms: true, acceptPrivacy: true };
const open = (sent: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
      body: JSON.stringify({ ...body, ...sent }),
    }),
  );

describe("POST /api/auth/verify-email (krizaka-internal#8774)", () => {
  beforeEach(() => {
    Object.assign(opening, { result: "VERIFIED", redeem: null });
    opening.calls.length = 0;
    opening.audited.length = 0;
  });

  it("a good link opens the account with what the person typed, and the answer is never cached", async () => {
    const answer = await open({ token: TOKEN });
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(opening.calls[0]!.slice(1, 3)).toEqual([TOKEN, { ...body, token: TOKEN }]);
  });

  it("a link that opens nothing is refused with its code", async () => {
    opening.result = "INVALID";
    const answer = await open({ token: TOKEN });
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ code: "VERIFY_INVALID" });
  });

  it.each([{ token: "not-a-token" }, { token: TOKEN, acceptPrivacy: false }, { token: TOKEN, password: "short" }])(
    "refuses a body it cannot read: %o",
    async (sent) => {
      expect((await open(sent)).status).toBeGreaterThanOrEqual(400);
      expect(opening.calls).toEqual([]);
    },
  );

  it("a pilot refused meanwhile leaves the account open, with its reason on the trail", async () => {
    opening.redeem = refuse(409, "COUPON_EXHAUSTED", "gone");
    expect((await open({ token: TOKEN })).status).toBe(200);
    expect(opening.audited).toMatchObject([
      { action: "billing.pilot_refused", detail: { at: "verification", reason: "COUPON_EXHAUSTED" } },
    ]);
  });
});
