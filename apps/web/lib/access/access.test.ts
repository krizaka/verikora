import { DOOR as EVERY_DOOR } from "@krizaka/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ signupOpen: true }));
vi.mock("../settings/instance", () => ({ appSettings: () => ({ get: async () => state.signupOpen }) }));

import { signupOpenNow } from "../settings/signup";
import { ACCESS_CLOSED, accessNow, assertAccess, DOOR, productClosed } from "./access";

const MAIL = { MAIL_PROVIDER: "mailgun", MAIL_API_KEY: "k", MAIL_DOMAIN: "mg.example.test" };
const refused = expect.objectContaining({ status: 403, body: { code: ACCESS_CLOSED } });
const thrownBy = (run: () => void): unknown => {
  try {
    run();
    return null;
  } catch (error) {
    return error;
  }
};

describe("who may use this deployment (APP_ACCESS, krizaka-internal#8043)", () => {
  beforeEach(() => {
    state.signupOpen = true;
  });

  it("an absent APP_ACCESS closes every way in", () => {
    for (const source of [{}, { APP_ACCESS: "" }, { APP_ACCESS: "opened" }, { APP_ACCESS: "closed" }]) {
      expect(productClosed(source), JSON.stringify(source)).toBe(true);
      for (const door of Object.values(EVERY_DOOR)) {
        expect(
          thrownBy(() => assertAccess(door, source)),
          door,
        ).toEqual(refused);
      }
    }
  });

  it("invitation refuses public sign-up whatever signup.open says", async () => {
    const source = { APP_ACCESS: "invitation", ...MAIL };
    expect(await signupOpenNow(source)).toBe(false);
    expect(thrownBy(() => assertAccess(DOOR.signUp, source))).toEqual(refused);
    expect(thrownBy(() => assertAccess(DOOR.invitedSignUp, source))).toBeNull();
    expect(thrownBy(() => assertAccess(DOOR.signIn, source))).toBeNull();
  });

  it("open leaves the sign-up to its setting, which can only narrow it", async () => {
    const source = { APP_ACCESS: "open", ...MAIL };
    expect(accessNow(source)).toBe("open");
    expect(await signupOpenNow(source)).toBe(true);
    state.signupOpen = false;
    expect(await signupOpenNow(source)).toBe(false);
  });
});
