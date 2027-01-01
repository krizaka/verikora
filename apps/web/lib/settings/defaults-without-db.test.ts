import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appSettings, resetAppSettings } from "./instance";
import { GLOBAL } from "./service";

describe("the settings of a deployment that has no database (krizaka-internal#8042)", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "");
    resetAppSettings();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAppSettings();
  });

  it("public pages read the registry defaults without a database", async () => {
    expect(await appSettings().get("signup.open")).toBe(false);
    const snapshot = await appSettings().snapshot();
    expect(snapshot).toBeDefined();
    expect(await appSettings().get("auth.sessionDays")).toBeGreaterThan(0);
  });

  it("refuses to change one: nothing would keep it", async () => {
    await expect(
      appSettings().set({ id: null, label: "test" }, GLOBAL, "auth.sessionDays", 3, new Date(0)),
    ).rejects.toThrow(/DATABASE_URL/);
  });
});
