import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  documents: [] as { object_key: string }[],
  registered: [] as unknown[][],
  saved: [] as unknown[][],
}));
vi.mock("@/lib/access", () => ({
  requireSession: async () => ({ account: { id: "owner", email: "owner@verikora.test", locale: "fr" } }),
}));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/db", () => ({ query: async () => h.documents }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_PUBLIC_URL: "https://app.verikora.test" }) }));
vi.mock("@/lib/settings/guards", () => ({
  assertFeature: async () => undefined,
  assertUserConnectors: async () => undefined,
}));
vi.mock("@/app/cloud-flow", () => ({ cloudFlow: () => ({}) }));
vi.mock("@/app/storage-providers", () => ({ providers: () => ({}) }));
vi.mock("@/lib/storage/cloud-connect", () => ({
  CLOUD: { dropbox: "dropbox" },
  completeConnection: async () => ({ cloud: "dropbox", clientId: "c", clientSecret: null, refreshToken: "r" }),
}));
vi.mock("@/lib/storage/own-providers", () => ({
  registerCloud: async (...args: unknown[]) => {
    h.registered.push(args);
    return "provider-1";
  },
}));
vi.mock("@/lib/storage/providers", () => ({ actorOf: () => ({}) }));
vi.mock("@/lib/storage/settings", async (original) => ({
  ...(await original<typeof import("@/lib/storage/settings")>()),
  loadSettings: async () => h.settings,
  saveCloud: async (...args: unknown[]) => h.saved.push(args),
}));

import { GET } from "./route";

const connect = async () => {
  const response = await GET(new Request("https://app.verikora.test/api/me/storage/cloud/callback?code=c&state=s"));
  return new URL(response.headers.get("location")!).searchParams.get("cloud");
};
const on = (connector: string) => ({ mode: "krizaka", s3: null, cloud: { connector, connected: false } });

describe("a cloud connected while documents are in a former one (krizaka-internal#8153)", () => {
  beforeEach(() => {
    h.documents = [{ object_key: "owner-1/doc-1/original.pdf" }];
    h.registered = [];
    h.saved = [];
  });

  it("another cloud is refused before anything is registered", async () => {
    h.settings = on("onedrive");
    expect(await connect()).toBe("STORAGE_IN_USE");
    expect([h.registered, h.saved]).toEqual([[], []]);
  });

  it("the same cloud is registered with the files its account must hold", async () => {
    h.settings = on("dropbox");
    expect(await connect()).toBe("connected");
    expect(h.registered[0]?.[4]).toEqual([h.documents[0]!.object_key]);
    expect(h.saved).toHaveLength(1);
  });
});
