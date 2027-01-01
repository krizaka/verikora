import { describe, expect, it } from "vitest";

import { assertOwnStorageEmpty, movesOwnStorage, type StorageChoice } from "./settings";

const BUCKET = {
  endpoint: "https://s3.example.test",
  region: "ca",
  bucket: "files",
  accessKeyId: "k",
  hasSecret: true,
};
const settings = (over: Partial<StorageChoice>): StorageChoice => ({
  mode: "krizaka",
  keepDefault: false,
  s3: null,
  cloud: null,
  testedAt: null,
  ...over,
});
const dropbox = (connected: boolean) =>
  settings({ mode: connected ? "cloud" : "krizaka", cloud: { connector: "dropbox", connected } });
const onS3 = settings({ mode: "s3", s3: BUCKET });

describe("documents stay on the storage the settings point to (krizaka-internal#8153)", () => {
  it.each([
    ["the first cloud", settings({}), { mode: "cloud", connector: "dropbox" }, false],
    ["the same cloud again", dropbox(true), { mode: "cloud", connector: "dropbox" }, false],
    ["a save that keeps the cloud", dropbox(true), { mode: "cloud" }, false],
    ["another cloud", dropbox(true), { mode: "cloud", connector: "google-drive" }, true],
    ["Krizaka instead of a connected cloud", dropbox(true), { mode: "krizaka" }, true],
    ["the disconnected cloud, connected again", dropbox(false), { mode: "cloud", connector: "dropbox" }, false],
    ["another cloud than the disconnected one", dropbox(false), { mode: "cloud", connector: "google-drive" }, true],
    ["an S3 after a disconnected cloud", dropbox(false), { mode: "s3", s3: BUCKET }, true],
    ["Krizaka after a disconnected cloud", dropbox(false), { mode: "krizaka" }, false],
    ["nothing kept after a disconnected cloud", dropbox(false), { mode: "none" }, false],
    ["a cloud instead of an S3", onS3, { mode: "cloud", connector: "dropbox" }, true],
    ["another bucket", onS3, { mode: "s3", s3: { ...BUCKET, bucket: "other" } }, true],
    ["the same bucket, a slash more", onS3, { mode: "s3", s3: { ...BUCKET, endpoint: `${BUCKET.endpoint}/` } }, false],
  ] as const)("%s", (_, current, next, moves) => {
    expect(movesOwnStorage(current, next)).toBe(moves);
  });

  it("another place is refused while a document is on the former one", async () => {
    const holding = (rows: unknown[]) => (async () => rows) as never;
    await expect(assertOwnStorageEmpty(holding([{}]), "owner")).rejects.toMatchObject({
      status: 409,
      body: { code: "STORAGE_IN_USE" },
    });
    await expect(assertOwnStorageEmpty(holding([]), "owner")).resolves.toBeUndefined();
  });
});
