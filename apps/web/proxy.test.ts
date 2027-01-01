import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { config, proxy } from "./proxy";

const request = (url: string) => new NextRequest(url, { headers: { host: new URL(url).host } });

describe("the proxy carries the language of the address to the page (the UX review's Y10)", () => {
  it("sets `x-locale` from the address's segment, so a 404 answers in that language", () => {
    expect(proxy(request("https://www.verikora.com/fr/nope")).headers.get("x-middleware-request-x-locale")).toBe("fr");
    expect(proxy(request("https://www.verikora.com/en/nope")).headers.get("x-middleware-request-x-locale")).toBe("en");
    expect(
      proxy(request("https://www.verikora.com/fr/app/documents/d1/rapport")).headers.get(
        "x-middleware-request-x-locale",
      ),
    ).toBe("fr");
  });
  it("walks every localised address, even one with a dot in a segment, so its 404 has the language", () => {
    expect(config.matcher.some((m) => new RegExp(`^${m}$`).test("/fr/screening/missing.pdf"))).toBe(true);
    expect(
      proxy(request("https://www.verikora.com/fr/screening/missing.pdf")).headers.get("x-middleware-request-x-locale"),
    ).toBe("fr");
  });
  it("an address that names a language keeps it, whatever the cookie says", () => {
    const res = proxy(
      new NextRequest("https://www.verikora.com/en/x", {
        headers: { host: "www.verikora.com", cookie: "NEXT_LOCALE=fr" },
      }),
    );
    expect(res.headers.get("x-middleware-request-x-locale")).toBe("en");
  });
});

// verikora#366 (Loi 96, Charter of the French language art. 52, 55): an address without a language opens in French.
describe("an address without a language opens in French; English stays a choice (verikora#366)", () => {
  const ask = (path: string, cookie?: string, host = "www.verikora.com") =>
    proxy(new NextRequest(`https://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } }));
  const goes = (res: Response) =>
    res.headers.get("location") ? new URL(res.headers.get("location")!, "https://www.verikora.com").pathname : null;

  it("no cookie: / goes to /fr, and every other address to its /fr twin", () => {
    expect(goes(ask("/"))).toBe("/fr");
    expect(goes(ask("/privacy"))).toBe("/fr/privacy");
    expect(goes(ask("/terms"))).toBe("/fr/terms");
    expect(goes(ask("/sign-up"))).toBe("/fr/sign-up");
  });
  it("NEXT_LOCALE=en: the same addresses go to /en", () => {
    expect(goes(ask("/", "NEXT_LOCALE=en"))).toBe("/en");
    expect(goes(ask("/sign-up", "NEXT_LOCALE=en"))).toBe("/en/sign-up");
  });
  it("NEXT_LOCALE=fr, or a value that is no language: French", () => {
    expect(goes(ask("/", "NEXT_LOCALE=fr"))).toBe("/fr");
    expect(goes(ask("/", "NEXT_LOCALE=de"))).toBe("/fr");
    expect(goes(ask("/", "NEXT_LOCALE="))).toBe("/fr");
  });
  it("opening /en/… stays English and keeps the choice in NEXT_LOCALE", () => {
    const res = ask("/en/privacy");
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toContain("NEXT_LOCALE=en");
  });
  it("the administration console follows the same rule", () => {
    expect(goes(ask("/", undefined, "admin.verikora.com"))).toBe("/fr");
    expect(goes(ask("/", "NEXT_LOCALE=en", "admin.verikora.com"))).toBe("/en");
  });
});

// krizaka-ui#827: a signed-in visitor never sees the public landing page; the bar's hint flag follows the session cookie.
describe("a signed-in visitor lands on their home, never on the landing page (krizaka-ui#827)", () => {
  const ask = (path: string, cookie?: string, host = "www.verikora.com") =>
    proxy(new NextRequest(`https://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } }));
  const goes = (res: Response) =>
    res.headers.get("location") ? new URL(res.headers.get("location")!, "https://www.verikora.com").pathname : null;

  it("/ , /fr and /en with the session cookie answer 307 to the home in the language, private and varying with the cookie", () => {
    for (const [path, home, cookie] of [
      ["/", "/fr/app", "verikora_session=ys1.x"],
      ["/", "/en/app", "verikora_session=ys1.x; NEXT_LOCALE=en"],
      ["/fr", "/fr/app", "verikora_session=ys1.x"],
      ["/en", "/en/app", "verikora_session=ys1.x"],
    ] as const) {
      const res = ask(path, cookie);
      expect(res.status).toBe(307);
      expect(goes(res)).toBe(home);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("vary")).toBe("Cookie");
    }
  });
  it("the Location is absolute on the configured public origin (Next's proxy throws on a relative one), never on the Host the request claims", () => {
    const res = proxy(
      new NextRequest("https://localhost:3000/fr", {
        headers: { host: "evil.example", "x-forwarded-host": "evil.example", cookie: "verikora_session=ys1.x" },
      }),
    );
    expect(res.headers.get("location")).toBe(
      `${(process.env.APP_PUBLIC_URL ?? "https://www.verikora.com").replace(/\/$/, "")}/fr/app`,
    );
  });
  it("a signed-out visitor still gets the landing page, and a public page stays reachable signed in", () => {
    expect(goes(ask("/fr"))).toBeNull();
    expect(goes(ask("/fr/docs", "verikora_session=ys1.x"))).toBeNull();
  });
  it("keeps the readable hint flag in step with the cookie on a public page, never carrying the token", () => {
    const set = ask("/fr/docs", "verikora_session=ys1.tok").headers.get("set-cookie") ?? "";
    expect(set).toContain("kz-session=1");
    expect(set).not.toContain("ys1.tok");
    expect(ask("/fr/docs", "kz-session=1").headers.get("set-cookie") ?? "").toContain("Max-Age=0");
  });
  it("the administration console is not a landing page", () => {
    expect(goes(ask("/fr", "verikora_session=ys1.x", "admin.verikora.com"))).not.toBe("/fr/app");
  });
});

// verikora#358: a cross-site request that carries the session cookie never writes.
describe("the API refuses a cross-site write that carries a cookie (verikora#358)", () => {
  const write = (headers: Record<string, string>, method = "POST") =>
    proxy(
      new NextRequest("https://www.verikora.com/api/me/settings", {
        method,
        headers: { host: "www.verikora.com", ...headers },
      }),
    );
  it("refuses a foreign Origin with the session cookie", () => {
    expect(write({ origin: "https://evil.example", cookie: "verikora_session=x" }).status).toBe(403);
    expect(write({ origin: "https://evil.example", cookie: "__cf_bm=x; verikora_session=y" }, "PUT").status).toBe(403);
    expect(write({ origin: "null", cookie: "verikora_session=x" }, "DELETE").status).toBe(403);
  });
  it("refuses Sec-Fetch-Site: cross-site with the session cookie, with no Origin", () => {
    expect(write({ "sec-fetch-site": "cross-site", cookie: "verikora_session=x" }).status).toBe(403);
  });
  it("lets the Mac app's write through with a third-party cookie", () => {
    const res = write({ origin: "tauri://localhost", cookie: "__cf_bm=x", authorization: "Bearer session-token" });
    expect(res.status).toBe(200);
  });
  it("lets the same origin, a read, and a request with no cookie through", () => {
    expect(write({ origin: "https://www.verikora.com", cookie: "a=b" }).status).toBe(200);
    expect(write({ origin: "https://evil.example", cookie: "a=b" }, "GET").status).toBe(200);
    expect(write({ origin: "https://evil.example" }).status).toBe(200);
    expect(write({ cookie: "a=b" }).status).toBe(200);
  });
});

describe("the locale cookie is hardened (verikora#358)", () => {
  it("is Secure on https and HttpOnly-free by design but SameSite=Lax", () => {
    const res = proxy(
      new NextRequest("https://www.verikora.com/en/x", {
        headers: { host: "www.verikora.com", "x-forwarded-proto": "https" },
      }),
    );
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/NEXT_LOCALE=en/);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
  });
  it("is not Secure on plain http://localhost, even in a production build, so WebKit keeps it", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const res = proxy(new NextRequest("http://localhost:3000/en/x", { headers: { host: "localhost:3000" } }));
      const cookie = res.headers.get("set-cookie") ?? "";
      expect(cookie).toMatch(/NEXT_LOCALE=en/);
      expect(cookie).not.toMatch(/Secure/i);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
