import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

// Closed, nothing is read: a door that reaches the database before it refuses fails here.
const touched = vi.hoisted(() => ({ queries: 0 }));
vi.mock("../db", () => {
  const read = async () => {
    touched.queries += 1;
    return [{ id: "a", role: "ADMIN", status: "ACTIVE" }];
  };
  return { query: read, transaction: read, isUuid: () => true };
});

import { pageSession, requireAdmin, requireSession } from "../access";
import { requireApiKey } from "../api-access";
import { fileByToken } from "../applicant-file";
import { openShare } from "../owner-report-shares";
import { viewForTenant } from "../screening";
import { ACCESS_CLOSED } from "./access";

const API = join(__dirname, "../../app/api");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
/** They let nobody in and read nobody's data: only the proxy closes them (all but the health, which the platform reads). */
const NO_DOOR = new Set([
  "healthz/route.ts",
  "app-config/route.ts",
  "auth/sign-out/route.ts",
  "auth/sign-up/status/route.ts",
  "batches/template/route.ts",
  "v1/openapi.json/route.ts",
]);

const files = readdirSync(API, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)route\.ts$/.test(f));
const params = async () => ({ id: "a", token: "t", sha256: "a".repeat(64) });
const requestOf = (file: string, method: string) =>
  new Request(`https://www.example.test/api/${relative(".", file).replace("/route.ts", "")}`, {
    method,
    headers: {
      authorization: "Bearer vk_live_x",
      cookie: "verikora_session=ys1.admin",
      "content-type": "application/json",
    },
    ...(method === "GET" ? {} : { body: "{}" }),
  });

describe("closed: the second lock, each way in by itself (krizaka-internal#8043)", () => {
  beforeEach(() => {
    touched.queries = 0;
    vi.stubEnv("APP_ACCESS", "closed");
  });

  it("closed refuses an administrator too", async () => {
    const req = requestOf("admin/users/route.ts", "GET");
    await expect(requireSession(req)).rejects.toMatchObject({ status: 403, body: { code: ACCESS_CLOSED } });
    await expect(requireAdmin(req)).rejects.toMatchObject({ status: 403, body: { code: ACCESS_CLOSED } });
    expect(await pageSession()).toBeNull();
    expect(touched.queries).toBe(0);
  });

  it("an API key opens nothing", async () => {
    const clock = { now: () => new Date() };
    await expect(
      requireApiKey(requestOf("v1/documents/route.ts", "GET"), "documents:read", clock),
    ).rejects.toMatchObject({
      status: 403,
      body: { code: ACCESS_CLOSED },
    });
  });

  it("a link sent before opens nothing: the pages that read its token refuse by themselves", async () => {
    const closed = { status: 403, body: { code: ACCESS_CLOSED } };
    await expect(fileByToken("t")).rejects.toMatchObject(closed);
    await expect(viewForTenant("t", new Date())).rejects.toMatchObject(closed);
    await expect(openShare("t", new Date())).rejects.toMatchObject(closed);
    expect(touched.queries).toBe(0);
  });

  it("each way in refuses by itself when closed", async () => {
    const open: string[] = [];
    for (const file of files.filter((f) => !NO_DOOR.has(f))) {
      const route = (await import(join(API, file))) as Record<string, unknown>;
      for (const method of METHODS) {
        const call = route[method];
        if (typeof call !== "function") {
          continue;
        }
        const answer = (await call(requestOf(file, method), { params: params() })) as Response;
        const text = await answer.text();
        if (answer.status !== 403 || !text.includes(ACCESS_CLOSED)) {
          open.push(`${method} ${file} ${answer.status} ${text.slice(0, 80)}`);
        }
      }
    }
    expect(open).toEqual([]);
    expect(touched.queries).toBe(0);
  });

  it("the doors are read from the routes that exist", () => {
    expect(files.length).toBeGreaterThan(80);
    expect(readFileSync(join(API, "auth/sign-in/route.ts"), "utf8")).toContain("assertAccess(DOOR.signIn)");
  });
});
