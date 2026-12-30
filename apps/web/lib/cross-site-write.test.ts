import { describe, expect, it } from "vitest";

import { isCrossSiteWrite, type WriteFacts } from "./cross-site-write";

const facts = (over: Partial<WriteFacts>): WriteFacts => ({
  method: "POST",
  hasSessionCookie: false,
  origin: "https://evil.example",
  fetchSite: null,
  ownHosts: ["www.verikora.com"],
  ...over,
});

describe("the cross-site write rule counts the session cookie only", () => {
  it("a cookie other than the session cookie is no ambient authority", () => {
    expect(isCrossSiteWrite(facts({ hasSessionCookie: false }))).toBe(false);
    expect(isCrossSiteWrite(facts({ hasSessionCookie: false, origin: null, fetchSite: "cross-site" }))).toBe(false);
  });
  it("the session cookie from a foreign origin is refused", () => {
    expect(isCrossSiteWrite(facts({ hasSessionCookie: true }))).toBe(true);
  });
});
