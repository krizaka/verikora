import { accessNow } from "@/lib/access/access";
import { APP_VERSION } from "@/lib/site";

export const dynamic = "force-dynamic";

/** Liveness for App Platform: the process answers, with its version and who may use it (`APP_ACCESS`). No database round trip, no secret. */
export function GET() {
  return Response.json({ status: "ok", version: APP_VERSION, access: accessNow() });
}
