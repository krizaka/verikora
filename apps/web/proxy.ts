import { accessRefusal, landingRedirect, sessionHint } from "@krizaka/auth";
import { type NextRequest, NextResponse } from "next/server";

import { productClosed } from "./lib/access/access";
import { isCrossSiteWrite } from "./lib/cross-site-write";
import { type HostRoute, isAdminHost, routeFor } from "./lib/host";
import { CLOSED_ROBOTS, devRedirect, indexableOn, isDevHost, NOINDEX_HEADER } from "./lib/indexing";
import { isPublicPath } from "./lib/public-routes.mjs";
import { SESSION_COOKIE } from "./lib/session-cookie";
import { SITE_URL } from "./lib/site";

/**
 * Every page exists in French and English (`/fr/…`, `/en/…`); an address without a language goes to the visitor's choice
 * (cookie `NEXT_LOCALE`), else French (Loi 96, verikora#366): English is a choice, never the default. admin.verikora.com serves only the administration console (lib/host.ts), never
 * indexed; dev.verikora.com never serves it. A deployment with APP_SEARCH_INDEXING=off (lib/indexing.ts) answers noindex on
 * every response — pages, redirects and the API — and a closed robots.txt without a sitemap. When nobody may use the product
 * (`APP_ACCESS=closed`, lib/access/access.ts) only the public list is served, before any other rule: the first of the two locks.
 */
const isLocale = (value: string | undefined): value is "en" | "fr" => value === "en" || value === "fr";
/** An address that names its language. */
const LOCALISED = /^\/(en|fr)(?:\/|$)/;
/** The files a crawler reads: each host and each deployment answers its own. */
const MACHINE_FILES: ReadonlySet<string> = new Set(["/robots.txt", "/sitemap.xml", "/llms.txt"]);
/** The cookie is Secure whenever the visitor reached us over https (behind the ingress: x-forwarded-proto); never on plain http, where WebKit drops a Secure cookie (the visual job runs the production build on http://localhost). */
const isSecure = (request: NextRequest): boolean =>
  (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "")) === "https";
const closedRobots = () => new NextResponse(CLOSED_ROBOTS, { headers: { "content-type": "text/plain" } });
const notFound = () => new NextResponse("Not found", { status: 404 });
/** krizaka-ui#827: a signed-in person never sees the public landing page; the cookie is a hint, the app and the API still resolve the session. */
const LANDING = ["/", "/fr", "/en"] as const;
const hinted = <T extends NextResponse>(response: T, request: NextRequest): T =>
  sessionHint(response, request, { cookie: SESSION_COOKIE, secure: process.env.NODE_ENV === "production" });
const seal = <T extends Response>(response: T, closed: boolean): T => {
  if (closed) {
    response.headers.set("x-robots-tag", NOINDEX_HEADER);
  }
  return response;
};

/** verikora#358: a state-changing API call with the session cookie must come from this site's own origin. */
function refusesCrossSiteWrite(request: NextRequest, host: string | null): boolean {
  const publicHost = new URL(process.env.APP_PUBLIC_URL ?? SITE_URL).host;
  return isCrossSiteWrite({
    method: request.method,
    hasSessionCookie: request.cookies.has(SESSION_COOKIE),
    origin: request.headers.get("origin"),
    fetchSite: request.headers.get("sec-fetch-site"),
    ownHosts: [publicHost, ...(host ? [host] : [])],
  });
}

/** The API passes through, except a cross-site write with the session cookie. */
function apiResponse(request: NextRequest, host: string | null): NextResponse {
  return refusesCrossSiteWrite(request, host)
    ? NextResponse.json({ error: "Cross-site request refused", code: "CROSS_SITE" }, { status: 403 })
    : NextResponse.next();
}

/** dev.verikora.com (APP_DEV_HOST): robots.txt closes everything; a page goes to www (308); healthz keeps serving. */
function devResponse(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname === "/robots.txt") {
    return closedRobots();
  }
  const to = devRedirect(
    request.method,
    request.nextUrl.pathname,
    request.nextUrl.search,
    process.env.APP_PUBLIC_URL ?? SITE_URL,
  );
  return to ? NextResponse.redirect(to, 308) : NextResponse.next();
}

/** The answers that need no page: a closed robots.txt, a 404, a redirect to the public host (admin.verikora.com stays admin.verikora.com). */
function directResponse(request: NextRequest, route: HostRoute, host: string | null): NextResponse | null {
  switch (route.kind) {
    case "robotsClosed":
      return closedRobots();
    case "notFound":
      return notFound();
    case "redirect": {
      const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
      return NextResponse.redirect(new URL(route.path, host ? `${proto}://${host}` : request.url));
    }
    default:
      return null;
  }
}

/** An address of the app's data or of a file: it answers a refusal, never a page. */
const answersData = (pathname: string): boolean =>
  pathname.startsWith("/api/") || pathname.startsWith("/.well-known/") || !LOCALISED.test(pathname);

/** What a closed product answers outside the public list: a refusal (403 `ACCESS_CLOSED`), or the closed page for an address people open. */
function closedResponse(request: NextRequest, locale: "en" | "fr"): NextResponse {
  const { status, headers, body } = accessRefusal();
  if (answersData(request.nextUrl.pathname)) {
    return NextResponse.json(body, { status, headers });
  }
  const forwarded = new Headers(request.headers);
  forwarded.set("x-locale", locale);
  return NextResponse.rewrite(new URL(`/${locale}/closed`, request.url), { status, request: { headers: forwarded } });
}

/** An address without a language that nothing routes by language or host: a file, or what the framework serves (`/_next/image`). */
const isPlainFile = (pathname: string): boolean =>
  (pathname.includes(".") || pathname.startsWith("/_next/")) &&
  !LOCALISED.test(pathname) &&
  !MACHINE_FILES.has(pathname) &&
  !pathname.startsWith("/api/") &&
  !pathname.startsWith("/.well-known/");

/** What is asked, once: the host, the language of the address (if it names one) and the visitor's choice. */
type Asked = Readonly<{
  host: string | null;
  admin: boolean;
  pathname: string;
  addressed: "en" | "fr" | null;
  locale: "en" | "fr";
}>;

function askedOf(request: NextRequest): Asked {
  const host = request.headers.get("host");
  const pathname = request.nextUrl.pathname;
  const segment = pathname.split("/")[1];
  const addressed = isLocale(segment) ? segment : null;
  const chosen = request.cookies.get("NEXT_LOCALE")?.value === "en" ? "en" : "fr";
  return { host, admin: isAdminHost(host), pathname, addressed, locale: addressed ?? chosen };
}

/** What a host closed to search engines answers to a crawler: a robots.txt that closes everything, no sitemap. */
function crawlerResponse(pathname: string): NextResponse | null {
  if (pathname === "/robots.txt") {
    return closedRobots();
  }
  return pathname === "/sitemap.xml" ? notFound() : null;
}

/** A signed-in person's way from the landing page to the app. None on the console's host, nor while the product is closed. */
function homeResponse(request: NextRequest, { admin, locale }: Asked): Response | null {
  if (admin || productClosed()) {
    return null;
  }
  return landingRedirect(request, {
    cookie: SESSION_COOKIE,
    landing: LANDING,
    home: () => `/${locale}/app`,
    origin: process.env.APP_PUBLIC_URL ?? SITE_URL,
  });
}

/** A page, routed by language and host. The language of the address is carried to it as `x-locale`: the 404 (no route, no params) answers in it (the UX review's Y10). */
function pageResponse(request: NextRequest, { host, pathname, addressed, locale }: Asked): NextResponse {
  const route = routeFor(host, pathname, locale);
  const direct = directResponse(request, route, host);
  if (direct) {
    return direct;
  }
  const forwarded = new Headers(request.headers);
  forwarded.set("x-locale", locale);
  const response =
    route.kind === "rewrite"
      ? NextResponse.rewrite(new URL(route.path, request.url), { request: { headers: forwarded } })
      : NextResponse.next({ request: { headers: forwarded } });
  if (addressed && request.cookies.get("NEXT_LOCALE")?.value !== addressed) {
    response.cookies.set("NEXT_LOCALE", addressed, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
      secure: isSecure(request),
    });
  }
  return hinted(response, request);
}

/** The answer of an address that is served. The API (and /.well-known) is not routed by language or host. */
function servedResponse(request: NextRequest, asked: Asked, closed: boolean): Response {
  const { host, admin, pathname } = asked;
  if (pathname.startsWith("/api/") || pathname.startsWith("/.well-known/")) {
    return apiResponse(request, host);
  }
  if (isDevHost(host)) {
    return devResponse(request);
  }
  const crawler = !admin && closed ? crawlerResponse(pathname) : null;
  return crawler ?? homeResponse(request, asked) ?? pageResponse(request, asked);
}

export function proxy(request: NextRequest) {
  const asked = askedOf(request);
  const { host, admin, pathname, locale } = asked;
  if (productClosed() && (admin || !isPublicPath(pathname))) {
    return seal(closedResponse(request, locale), true);
  }
  if (isPlainFile(pathname)) {
    return NextResponse.next();
  }
  // Closed to search engines: the consoles and the dev host always; every other host but the public one (APP_PUBLIC_URL's:
  // www.verikora.com) when APP_SEARCH_INDEXING=off.
  const closed = admin || isDevHost(host) || !indexableOn(host);
  return seal(servedResponse(request, asked, closed), closed);
}

export const config = {
  // Every address but the build's own assets: a path with a dot too, so that a closed product leaves none aside. Open, a plain file
  // passes (`isPlainFile`) and a localised address with a dot is routed like a page (`/fr/screening/missing.pdf`, whose 404 needs the language, Y10).
  matcher: ["/((?!_next/static/).*)"],
};
