import { describe, expect, it } from "vitest";

import { LOCALES } from "./i18n";
import { siteJsonLd } from "./seo";

describe("the structured data of a page", () => {
  it("the structured data names no code repository", () => {
    for (const locale of LOCALES) {
      const data = siteJsonLd(locale);
      const software = data["@graph"].find((node) => node["@type"] === "SoftwareApplication");
      expect(software, locale).toBeDefined();
      expect(software, locale).not.toHaveProperty("codeRepository");
      // The licence of the code lived at an address of the repository: it goes with it (krizaka-internal#8044).
      expect(JSON.stringify(data), locale).not.toMatch(/github\.com|LICENSE/);
    }
  });
});
