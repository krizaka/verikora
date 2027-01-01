import { describe, expect, it } from "vitest";

import { transferProblems, transferRegister } from "./transfers";

const ids = (env: Record<string, string | undefined>) =>
  transferProblems(env).map((problem) => /transfer "([^"]+)"/.exec(problem)?.[1]);

describe("the transfers a deployment uses (krizaka-internal#8042)", () => {
  it("a transfer is used when one of its keys is set", () => {
    expect(ids({})).toEqual([]);
    expect(ids({ MAIL_API_KEY: "key" })).toEqual(["mail"]);
    expect(ids({ AI_API_KEY: "oz_key" })).toEqual(["engine", "engine-model"]);
    expect(transferProblems({ MAIL_API_KEY: "key" })[0]).toMatch(/where|retention|agreement/);
  });

  it("a key that is empty or says « none » uses nothing", () => {
    expect(ids({ MAIL_API_KEY: " ", AI_PROVIDER: "none", MEDIA_DOCUMENTS_PROVIDER: "none" })).toEqual([]);
  });

  it("the production store never counts as the development one", () => {
    expect(ids({ MEDIA_DOCUMENTS_PROVIDER: "s3", MEDIA_S3_BUCKET: "b" })).toEqual(["documents-s3"]);
  });

  it("every entry says which variable opens it, so none can be used unseen", () => {
    expect(transferRegister.entries.filter((entry) => entry.env.length === 0)).toEqual([]);
  });
});
