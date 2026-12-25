import { describe, expect, it } from "vitest";

import { getDictionary } from "./i18n";
import { llmsText, siteJsonLd } from "./seo";

/** The words of the public pages (krizaka-internal#4148): one sentence, no licence of the code, no promise the product cannot keep. */
const LOCALES = ["en", "fr"] as const;
const SENTENCE = {
  fr: "Faites lire le bail avant la signature",
  en: "Have the lease read before signing",
} as const;
const REFUSED =
  /Apache|\bMIT\b|open[- ]source|\blibre\b|audit gratuit|free audit|coming soon|bientôt|lisez avant de signer/i;

describe("the words of the public pages", () => {
  it.each(LOCALES)("%s: the title states the sentence and the meta description names its reader", (locale) => {
    const t = getDictionary(locale);
    expect(t.landing.title).toContain(SENTENCE[locale]);
    expect(t.meta.description).toContain(
      locale === "fr"
        ? "Pour les gestionnaires d’immeubles résidentiels au Québec."
        : "For residential property managers in Québec.",
    );
  });

  it("names no licence and keeps no refused promise in llms.txt and the structured data", () => {
    const llms = llmsText();
    expect(llms).toContain("## Publisher");
    for (const text of [llms, JSON.stringify(siteJsonLd("en")), JSON.stringify(siteJsonLd("fr"))]) {
      expect(text).not.toMatch(REFUSED);
      expect(text).not.toMatch(/FSL-|licen[cs]e/i);
    }
  });
});
