import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import { TERMS_VERSION } from "./signup";

/**
 * What each version recorded on an account stands for (`accounts.terms_version`): the fingerprint of the terms and of the privacy
 * notice, in both languages. A changed text takes a new `TERMS_VERSION` and a new line here; a line is never edited.
 * The first line is the last text that carried its version: earlier edits kept the version, which this list now refuses.
 */
const ACCEPTED_TEXTS: Readonly<Record<string, string>> = {
  "2026-10-27-draft": "1f6cef5200cd49d15035987944926eda4a953c1d6554b2d3fe6ac2eea6c7e0a9",
  "2026-12-25-draft": "166a1139c7ed50fd79c43470619e96ffb04f2b73851c080b2f7fe6d859260589",
};
const fingerprint = () =>
  createHash("sha256")
    .update(JSON.stringify([fr.terms, en.terms, fr.privacy, en.privacy]))
    .digest("hex");

const text = (d: typeof fr) => d.terms.sections.map((s) => `${s.h} ${s.p}`).join("\n");

describe("the terms of use (verikora#439)", () => {
  it("has the same sections in French (the reference) and in English", () => {
    expect(fr.terms.sections).toHaveLength(en.terms.sections.length);
    for (const s of [...fr.terms.sections, ...en.terms.sections]) {
      expect(s.h.length).toBeGreaterThan(3);
      expect(s.p.length).toBeGreaterThan(80);
    }
  });

  it("reserves Krizaka's rights: IP, a licence limited to the subscription, no resale or white label, marks", () => {
    const french = text(fr);
    for (const needle of [
      "appartiennent à Technologies Krizaka Inc.",
      "Pour la durée de votre abonnement seulement",
      "non cessible et non sous-licenciable",
      "marque blanche",
      "service concurrent",
      "Loi sur le droit d’auteur",
      "Loi sur les marques de commerce",
      "politique de marques de Krizaka",
      "sa propre licence",
      "décompiler",
    ]) {
      expect(french, needle).toContain(needle);
    }
    const english = text(en);
    for (const needle of [
      "belong to Technologies Krizaka Inc.",
      "For the length of your subscription only",
      "non-transferable, non-sublicensable",
      "white label",
      "competing service",
      "Copyright Act",
      "Trademarks Act",
      "Krizaka's trademark policy",
      "its own licence",
      "decompile",
    ]) {
      expect(english, needle).toContain(needle);
    }
  });

  it("limits liability with the law cited, and names Québec law and the courts of Montréal", () => {
    const french = text(fr);
    for (const needle of [
      "Limitation de responsabilité",
      "art. 1474 C.c.Q.",
      "articles 1435 à 1437 C.c.Q.",
      "art. 10 de la Loi sur la protection du consommateur",
      "lois du Québec",
      "district judiciaire de Montréal",
      "art. 3149 C.c.Q.",
      "art. 33 du Code de procédure civile",
      "Charte de la langue française",
    ]) {
      expect(french, needle).toContain(needle);
    }
    const english = text(en);
    for (const needle of [
      "Limitation of liability",
      "art. 1474 C.c.Q.",
      "arts. 1435 to 1437 C.c.Q.",
      "laws of Québec",
      "judicial district of Montréal",
      "art. 3149 C.c.Q.",
      "French prevails",
    ]) {
      expect(english, needle).toContain(needle);
    }
  });

  it("a changed text of the terms or of the privacy notice takes a new version", () => {
    expect(
      ACCEPTED_TEXTS[TERMS_VERSION],
      "the legal texts changed: raise TERMS_VERSION (lib/signup.ts) and add its line to ACCEPTED_TEXTS",
    ).toBe(fingerprint());
    expect(new Set(Object.values(ACCEPTED_TEXTS)).size, "one text per version").toBe(
      Object.keys(ACCEPTED_TEXTS).length,
    );
  });

  it("says the text awaits the lawyer and never claims it was reviewed", () => {
    expect(fr.terms.status).toContain("en attente de relecture par l’avocat");
    expect(en.terms.status).toContain("awaiting review by the lawyer");
    expect(`${text(fr)} ${text(en)}`).not.toMatch(/relu par|revu par|reviewed by (a|the) lawyer/i);
    expect(readFileSync(new URL("../app/[locale]/terms/page.tsx", import.meta.url), "utf8")).toContain(
      'data-lawyer-review="pending"',
    );
  });

  it("keeps the code licence out of the reverse-engineering clause: only what is not published", () => {
    expect(TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}/);
    const clause = (d: typeof fr, h: RegExp) => d.terms.sections.find((s) => h.test(s.h))?.p ?? "";
    expect(clause(fr, /^Usages interdits/)).toContain("qui ne sont pas publiées");
    expect(clause(en, /^Prohibited uses/)).toContain("that are not published");
  });
});
