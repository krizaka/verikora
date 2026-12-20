import { afterEach, describe, expect, it, vi } from "vitest";

import { sendApplicantDocument } from "./upload";

/** The request the applicant's browser would make, captured: the link token rides in a header, never in the body (krizaka-internal#6804). */
class FakeXhr {
  static last: FakeXhr;
  headers: Record<string, string> = {};
  sent: unknown;
  status = 201;
  response: unknown = null;
  responseType = "";
  upload: { onprogress?: (e: { loaded: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  constructor() {
    FakeXhr.last = this;
  }
  open() {}
  abort() {}
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.sent = body;
    this.onload?.();
  }
}

describe("sendApplicantDocument (krizaka-internal#6804)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the link token in the x-applicant-token header and puts no token key in the FormData", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const token = "t".repeat(30);
    await sendApplicantDocument(
      token,
      "pay-stub",
      new File(["x"], "stub.pdf", { type: "application/pdf" }),
      new AbortController().signal,
      () => undefined,
    );
    const body = FakeXhr.last.sent as FormData;
    expect(FakeXhr.last.headers["x-applicant-token"]).toBe(token);
    expect([...body.keys()].sort()).toEqual(["file", "typeId"]);
    expect(body.has("token")).toBe(false);
  });
});
