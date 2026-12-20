import { openApiDocument } from "@/lib/api-v1/openapi";
import { SITE_URL } from "@/lib/site";

/** The OpenAPI document of the public API (verikora#202): public, like the contract it describes. Its server is the public address, never a Host the caller chose (verikora#358). */
export function GET() {
  const server = new URL(process.env.APP_PUBLIC_URL ?? SITE_URL).origin;
  return Response.json(openApiDocument(server), {
    headers: { "cache-control": "public, max-age=300" },
  });
}
