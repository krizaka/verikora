import { describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

/** The public copy speaks first to freelancers and small businesses (krizaka-internal#8652); the registries are « in preparation » (verikora#359). */
const COPIES = [
  {
    name: "fr",
    m: fr,
    audience: /travailleurs autonomes et les petites entreprises du Québec/i,
    preparing: /en préparation/i,
  },
  {
    name: "en",
    m: en,
    audience: /freelancers and small businesses in Québec/i,
    preparing: /in preparation/i,
  },
];

const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

describe.each(COPIES)("the $name home copy", ({ m, audience, preparing }) => {
  it("addresses freelancers and small businesses first, in the description and the hero", () => {
    expect(m.meta.description).toMatch(audience);
    expect(m.publicHome.hero.audience).toMatch(audience);
  });

  it("speaks of the month in the paid row, not of a single document", () => {
    expect(m.pricing.plans.agency.features[0]).toMatch(/mois|month/i);
  });

  it("names the registries only as « in preparation », and the soon list stays without a price", () => {
    const registries = /SOQUIJ|TAL|plumitif/;
    for (const line of [m.meta.description, ...strings(m.publicHome)]) {
      if (registries.test(line)) {
        expect(line).toMatch(preparing);
      }
    }
    for (const item of Object.values(m.pricing.soon.items)) {
      expect(`${item.name} ${item.text}`).not.toMatch(/\d\s?\$|\$\s?\d/);
    }
  });
});
