import { Grid } from "@krizaka/ui/columns";
import { DescriptionList } from "@krizaka/ui/description-list";
import { Section } from "@krizaka/ui/page";
import { Stat } from "@krizaka/ui/stat";

import type { Messages } from "@/lib/i18n";
import type { HomeReading } from "@/lib/public-home";

/** What each ruleset checks and does not check, under the number of its rules; then what no check replaces. */
export function HomeLimits({
  words,
  legalAdvice,
  reading,
}: Readonly<{ words: Messages["publicHome"]["limits"]; legalAdvice: string; reading: HomeReading }>) {
  return (
    <Section id="limites" title={words.title}>
      <Grid columns={{ compact: 1, regular: 1, expanded: 3 }} gap="xl">
        {reading.examples.map(({ id, total }) => (
          <div key={id} className="flex flex-col gap-5 border-t border-border-default pt-5">
            <Stat label={words[id].label} value={total} />
            <DescriptionList
              items={[
                { term: words.checks, details: words[id].does },
                { term: words.checksNot, details: words[id].doesNot },
              ]}
            />
          </div>
        ))}
      </Grid>
      <p className="m-0 mt-8 text-pretty text-body-md font-semibold text-fg">
        {reading.awaitsReview ? `${words.unreviewed} ${legalAdvice}` : legalAdvice}
      </p>
    </Section>
  );
}
