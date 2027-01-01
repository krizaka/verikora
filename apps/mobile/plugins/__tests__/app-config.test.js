const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const { getConfig } = require("expo/config");

const ROOT = join(__dirname, "..", "..");
const written = JSON.parse(readFileSync(join(ROOT, "app.json"), "utf8")).expo;
const before = process.env.MOBILE_BUILD_OWNER;

/** The config as the Expo tools load it, with the owner the environment names. */
function configWith(owner) {
  delete process.env.MOBILE_BUILD_OWNER;
  if (owner !== undefined) {
    process.env.MOBILE_BUILD_OWNER = owner;
  }
  return getConfig(ROOT, { skipSDKVersionRequirement: true }).exp;
}

afterAll(() => {
  delete process.env.MOBILE_BUILD_OWNER;
  if (before !== undefined) {
    process.env.MOBILE_BUILD_OWNER = before;
  }
});

describe("the app's Expo config (krizaka-internal#7522)", () => {
  it("reads the owner from the environment", () => {
    expect(configWith("fake-org")).toMatchObject({ ...written, owner: "fake-org" });
  });

  it("has no owner when the environment names none", () => {
    for (const none of [undefined, ""]) {
      const config = configWith(none);
      expect(config).not.toHaveProperty("owner");
      expect(config.extra.eas.projectId).toBe(written.extra.eas.projectId);
    }
  });

  it("keeps no owner in app.json", () => {
    expect(written).not.toHaveProperty("owner");
  });
});
