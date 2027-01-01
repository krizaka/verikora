import { randomUUID } from "node:crypto";

import { z } from "zod";

import { assertAccess, DOOR } from "@/lib/access/access";
import { audit } from "@/lib/audit";
import { clientAddress } from "@/lib/client-address";
import { redeemCreditCode } from "@/lib/coupons/pilot";
import { transaction } from "@/lib/db";
import { codeOf, handle, HttpError, readJson, refuse } from "@/lib/http";
import { limit } from "@/lib/limits";
import { assertOpen } from "@/lib/settings/guards";
import { isVerifyToken, openAccountBody, verifyEmail } from "@/lib/signup";

const body = openAccountBody.extend({ token: z.string().refine(isVerifyToken) });

/** The page of a sign-up's link: the password and the acceptance open the account (a POST: a mail scanner opening the link spends nothing). Then the person signs in. */
export function POST(req: Request) {
  return handle(async () => {
    assertAccess(DOOR.emailVerification);
    await assertOpen({ role: "USER" });
    await limit("verifyEmail", req, null);
    const input = await readJson(req, body);
    const result = await verifyEmail(
      {
        run: transaction,
        // The pilot code typed at sign-up is redeemed now that the address is real. A refusal (the pot ran out meanwhile) leaves the account confirmed and is on the trail.
        redeemPilot: async (accountId, code) => {
          try {
            await redeemCreditCode({
              code,
              accountId,
              idempotencyKey: `signup-pilot-${randomUUID()}`,
              ip: clientAddress(req.headers),
              pilotOnly: true,
              headers: req.headers,
            });
          } catch (error) {
            await audit({
              action: "billing.pilot_refused",
              actorId: accountId,
              actorLabel: "sign-up",
              detail: { at: "verification", reason: error instanceof HttpError ? codeOf(error, "ERROR") : "ERROR" },
              headers: req.headers,
            });
          }
        },
      },
      input.token,
      input,
      new Date(),
    );
    if (result === "INVALID") {
      throw refuse(400, "VERIFY_INVALID", "This link is invalid or has expired");
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  }, req);
}
