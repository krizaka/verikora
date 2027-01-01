import { startAnalysis } from "@verikora/core";
import { describe, expect, it } from "vitest";

import { REUSE_RULE } from "./preflight-events";

describe("the reuse of a held result", () => {
  it("every input of a check has its reuse rule", () => {
    const inputs = new Set(startAnalysis.options.flatMap((option) => Object.keys(option.shape)));
    // A new input of a check's request fails here until it is decided: compared (a run at another value is never reused) or ignored.
    expect([...inputs].sort()).toEqual(Object.keys(REUSE_RULE).sort());
  });
});
