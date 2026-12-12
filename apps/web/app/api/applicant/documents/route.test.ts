import { beforeEach, describe, expect, it, vi } from "vitest";

import { refuse } from "@/lib/http";

const fileByToken = vi.fn();
vi.mock("@/lib/applicant-file", () => ({
  fileByToken: (t: string) => fileByToken(t),
  uploadApplicantDocument: vi.fn(),
}));
vi.mock("@/lib/limits", () => ({ limit: vi.fn(async () => undefined) }));

import { POST } from "./route";

const TOKEN = "t".repeat(32);

function upload(headers: Record<string, string>) {
  const req = new Request("https://www.verikora.com/api/applicant/documents", { method: "POST", headers });
  const formData = vi.spyOn(req, "formData");
  return { req, formData };
}

describe("the applicant upload authenticates the link before it parses the multipart body", () => {
  beforeEach(() => {
    fileByToken.mockReset();
  });

  it("refuses a request with no token header, never reading the body", async () => {
    const { req, formData } = upload({});
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(formData).not.toHaveBeenCalled();
  });

  it("refuses an unknown link, never reading the body", async () => {
    fileByToken.mockRejectedValue(refuse(404, "NOT_FOUND", "No such link"));
    const { req, formData } = upload({ "x-applicant-token": TOKEN });
    const res = await POST(req);
    expect(res.status).toBe(404);
    expect(fileByToken).toHaveBeenCalledWith(TOKEN);
    expect(formData).not.toHaveBeenCalled();
  });
});
