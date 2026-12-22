// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { fitMessage, fitOfFinding } from "../e2e/visual/finding-fit.mjs";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the visual check's reading of a finding card", () => {
  it("says missing, not overflowing, when the card is not in the page", () => {
    expect(fitOfFinding("TS-G-001")).toBe("missing");
    expect(fitMessage("TS-G-001", "missing")).toBe("finding TS-G-001 is missing: its card is not in the page");
  });

  it("says fits for a card that is in the page and inside its box (jsdom has no layout: every width is 0)", () => {
    document.body.innerHTML = '<li id="finding-TS-G-001"></li>';
    expect(fitOfFinding("TS-G-001")).toBe("fits");
  });

  it("says overflows, with its own message, when the card is wider than its box", () => {
    document.body.innerHTML = '<li id="finding-TS-G-001"></li>';
    Object.defineProperty(document.getElementById("finding-TS-G-001"), "scrollWidth", { value: 500 });
    expect(fitOfFinding("TS-G-001")).toBe("overflows");
    expect(fitMessage("TS-G-001", "overflows")).toBe("finding TS-G-001 overflows its card");
  });
});
