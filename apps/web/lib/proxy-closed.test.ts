import { readdirSync } from "node:fs";
import { join } from "node:path";

import { ACCESS_CLOSED } from "@krizaka/auth";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { config, proxy } from "../proxy";
import { isPublicPath, PUBLIC_ROUTES } from "./public-routes.mjs";

const HOST = "www.verikora.com";
const ask = (path: string, { host = HOST, cookie = "" } = {}) =>
  proxy(new NextRequest(`https://${host}${path}`, { headers: { host, cookie } }));

describe("the proxy of a closed product (krizaka-internal#8043)", () => {
  beforeEach(() => vi.stubEnv("APP_ACCESS", "closed"));
  afterEach(() => vi.unstubAllEnvs());

  it.each([...PUBLIC_ROUTES, "/og.png", "/icon.svg", "/robots.txt", "/sitemap.xml", "/llms.txt", "/api/healthz"])(
    "%s is served",
    (path) => {
      expect(isPublicPath(path)).toBe(true);
      expect(ask(path).status).toBe(200);
    },
  );

  it.each([
    "/api/documents",
    "/api/healthz/",
    "/api/HEALTHZ",
    "/api/admin/users",
    "/api/v1/openapi.json",
    "/.well-known/assetlinks.json",
    "/anything.json",
    "/fr.pdf",
  ])("%s answers the refusal", async (path) => {
    const answer = ask(path);
    expect(answer.status).toBe(403);
    expect(await answer.json()).toMatchObject({ code: ACCESS_CLOSED });
  });

  it.each([
    "/fr/sign-in",
    "/en/sign-up",
    "/fr/reset-password",
    "/fr/app",
    "/fr/screening/missing.pdf",
    "/fr/privacy/x",
  ])("%s shows the closed page, in its language", (path) => {
    const answer = ask(path);
    expect(answer.status).toBe(403);
    expect(answer.headers.get("x-middleware-rewrite")).toBe(`https://${HOST}/${path.slice(1, 3)}/closed`);
  });

  it("the pictures and the manifest the pages name are served: every one of `app/`", () => {
    const named = readdirSync(join(__dirname, "../app")).filter((file) => /\.(?:png|svg|ico|webmanifest)$/.test(file));
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter((file) => !isPublicPath(`/${file}`))).toEqual([]);
  });

  it("the console's host serves nothing, its home included", () => {
    expect(ask("/fr", { host: "admin.verikora.com" }).status).toBe(403);
  });

  it("a session left from before leads nowhere: the home is the home", () => {
    expect(ask("/fr", { cookie: "verikora_session=ys1.old; __Host-verikora_session=ys1.old" }).status).toBe(200);
  });

  it("open, a plain file and a localised address with a dot pass as before", () => {
    vi.stubEnv("APP_ACCESS", "open");
    expect(ask("/anything.json").status).toBe(200);
    expect(
      ask("/_next/image?url=%2Fog.png&w=64&q=75").headers.get("location"),
      "no language is added to it",
    ).toBeNull();
    expect(ask("/fr/screening/missing.pdf").headers.get("x-middleware-request-x-locale")).toBe("fr");
  });

  it("the matcher leaves aside the build's assets only", () => {
    const [matcher] = config.matcher;
    const seen = (path: string) => new RegExp(`^${matcher}$`).test(path);
    for (const path of [
      "/",
      "/fr",
      "/og.png",
      "/a.b.c",
      "/api/x",
      "/_next/data/x.json",
      "/_next/image/x",
      "/_next/staticx",
    ]) {
      expect(seen(path), path).toBe(true);
    }
    expect(seen("/_next/static/chunk.js")).toBe(false);
  });
});
