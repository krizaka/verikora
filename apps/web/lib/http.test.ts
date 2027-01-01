import { describe, expect, it, vi } from "vitest";

import { codeOf, fieldText, handle, HttpError, refuse } from "./http";

describe("fieldText", () => {
  const form = new FormData();
  form.set("token", "abc");
  form.set("upload", new File(["x"], "x.txt"));

  it("reads a text field", () => expect(fieldText(form, "token")).toBe("abc"));
  it("is empty for an absent field, a file or no form", () => {
    expect(fieldText(form, "missing")).toBe("");
    expect(fieldText(form, "upload")).toBe("");
    expect(fieldText(null, "token")).toBe("");
  });
});

describe("codeOf", () => {
  it("is the code an HttpError answers with", () =>
    expect(codeOf(refuse(400, "BAD_REQUEST", "no"), "FALLBACK")).toBe("BAD_REQUEST"));
  it("is the fallback when the body names no text code", () => {
    expect(codeOf(new HttpError(500, "no"), "FALLBACK")).toBe("FALLBACK");
    expect(codeOf(new HttpError(500, "no", { code: { nested: true } }), "FALLBACK")).toBe("FALLBACK");
  });
});

const call = (id?: string) => new Request("https://verikora.test/api/x", id ? { headers: { "x-request-id": id } } : {});

// krizaka-internal#3214: the DO ingress replaces an app's 502 (and its JSON body) with its own HTML page and a 504; the headers are kept.
describe("handle", () => {
  it("names the refusal's code in a header too, so a client behind the ingress still reads it", async () => {
    const res = await handle(async () => {
      throw refuse(502, "SOVKORA_KEY", "Sovkora answered 401");
    }, call());
    expect(res.status).toBe(502);
    expect(res.headers.get("x-error-code")).toBe("SOVKORA_KEY");
    expect(await res.json()).toMatchObject({ code: "SOVKORA_KEY" });
  });

  it("keeps the refusal's own headers, and adds no code header when the body names none", async () => {
    const busy = await handle(async () => {
      throw new HttpError(429, "busy", { code: "SOVKORA_BUSY" }, { "Retry-After": "15" });
    }, call());
    expect(busy.headers.get("retry-after")).toBe("15");
    expect(busy.headers.get("x-error-code")).toBe("SOVKORA_BUSY");
    const bare = await handle(async () => {
      throw new HttpError(500, "no");
    }, call());
    expect(bare.headers.get("x-error-code")).toBeNull();
  });
});

describe("handle: the retry hint rides in the headers too (the ingress keeps them)", () => {
  it("answers Retry-After next to X-Error-Code", async () => {
    const res = await handle(async () => {
      throw new HttpError(502, "down", { code: "SOVKORA_UNAVAILABLE" }, { "Retry-After": "30" });
    }, call());
    expect(res.headers.get("retry-after")).toBe("30");
    expect(res.headers.get("x-error-code")).toBe("SOVKORA_UNAVAILABLE");
  });
});

describe("handle: a request id follows the request into its error (krizaka-internal#4056)", () => {
  it("puts the proxy's id, or a fresh one, in the body and the header of a refusal", async () => {
    const sent = new Request("http://x/api", { headers: { "x-request-id": "proxy-id-12345" } });
    const res = await handle(async () => {
      throw new HttpError(422, "slow", { code: "PHOTO_TOO_SLOW" });
    }, sent);
    expect(res.headers.get("x-request-id")).toBe("proxy-id-12345");
    expect(await res.json()).toMatchObject({ code: "PHOTO_TOO_SLOW", requestId: "proxy-id-12345" });
    const fresh = await handle(async () => {
      throw new Error("boom");
    }, new Request("http://x/api"));
    expect(fresh.status).toBe(500);
    expect((await fresh.json()).requestId).toBe(fresh.headers.get("x-request-id"));
  });
});

describe("the request id", () => {
  const call = (id?: string) =>
    new Request("https://verikora.test/api/x", id ? { headers: { "x-request-id": id } } : {});

  it("handle needs the request", () => {
    // @ts-expect-error the request is required: no route answer loses its id
    const withoutRequest = () => handle(async () => new Response(null));
    expect(withoutRequest).toBeTypeOf("function");
    expect(handle).toHaveLength(2);
  });

  it("an answer carries the request id and is otherwise untouched", async () => {
    const res = await handle(
      async () => Response.json({ ok: true }, { status: 201, headers: { "Cache-Control": "no-store" } }),
      call("proxy-id-12345"),
    );
    expect(res.headers.get("x-request-id")).toBe("proxy-id-12345");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect([res.status, await res.json()]).toEqual([201, { ok: true }]);
    const moved = await handle(async () => Response.redirect("https://verikora.test/fr", 303), call("proxy-id-12345"));
    expect([moved.status, moved.headers.get("location"), moved.headers.get("x-request-id")]).toEqual([
      303,
      "https://verikora.test/fr",
      "proxy-id-12345",
    ]);
    expect((await handle(async () => new Response(null, { status: 204 }), call())).status).toBe(204);
  });

  it("a refusal carries the request id", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await handle(async () => {
      throw refuse(403, "FORBIDDEN", "no");
    }, call("proxy-id-12345"));
    expect(res.headers.get("x-request-id")).toBe("proxy-id-12345");
    expect(await res.json()).toMatchObject({ code: "FORBIDDEN", requestId: "proxy-id-12345" });
    expect(warn.mock.calls.flat().join(" ")).toContain("proxy-id-12345");
    warn.mockRestore();
  });

  it("an unexpected error carries the request id", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await handle(async () => {
      throw new Error("secret detail");
    }, call());
    const id = res.headers.get("x-request-id");
    expect(id).toBeTruthy();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong", code: "INTERNAL", requestId: id });
    err.mockRestore();
  });
});
