import { Section } from "@krizaka/ui/page";

import type { Messages } from "@/lib/i18n";

import { SentenceRows } from "./SentenceRows";

/** What the product does not do, in whole sentences; the lawyer's one only while the ruleset awaits that review. */
export function HomeLimits({
  words,
  awaitsLawyer,
}: Readonly<{ words: Messages["publicHome"]["limits"]; awaitsLawyer: boolean }>) {
  const law = awaitsLawyer ? `${words.law} ${words.lawyer}` : words.law;
  return (
    <Section id="limites" title={words.title}>
      <SentenceRows size="lg" items={[words.decide, law, words.special, words.signed, words.building]} />
    </Section>
  );
}
