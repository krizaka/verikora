import { describe, expect, it } from "vitest";

import ownEn from "./own.en.json";
import ownFr from "./own.fr.json";

describe("the storage sentence of Settings", () => {
  it("storageBody says what the code does: documents stay on the Mac, only what a check needs is sent", () => {
    expect(ownFr.settings.storageBody).toContain(
      "Vos documents restent sur votre Mac. Seul ce qu'une vérification demande est envoyé.",
    );
    expect(ownEn.settings.storageBody).toContain("Documents stay on your Mac. Only what a check needs is sent.");
  });

  it("storageBody no longer claims that documents never leave the folders", () => {
    expect(ownFr.settings.storageBody).not.toContain("n'en sortent pas");
    expect(ownEn.settings.storageBody).not.toContain("never leave them");
  });
});
