"use client";

import { GivenReceived, type GivenReceivedLabels, MarkedText, type PairExample } from "@krizaka/ui/beta/given-received";
import { Page } from "@krizaka/ui/page";
import { PageHero } from "@krizaka/ui/page-hero";
import { type ReactNode, useState } from "react";

/** The document's lines the page prints: data, so that they travel inside the one element marked `data-demo`. */
export interface DocumentExcerpt {
  title: string;
  lines: readonly string[];
  /** The passages marked in the lines. */
  quotes: readonly string[];
  /** The words of the empty signature line, when the run found no signature. */
  unsigned?: string;
}

export interface OpeningExample extends Omit<PairExample, "given"> {
  excerpt: DocumentExcerpt;
  /** The last word of the page's title while this example is open. */
  word: string;
  /** Under the pair: that the document is a fictional example, and the day of the run. */
  caption: ReactNode;
}

export interface HomeOpeningProps {
  /** The title without its last word. */
  title: string;
  lead: string;
  /** Under the lead: the action, then the state. */
  children: ReactNode;
  /** What the examples are. */
  label: string;
  labels: GivenReceivedLabels;
  examples: readonly [OpeningExample, ...OpeningExample[]];
  /** The mark of sample data: the export guard skips its amounts, in the page and in its payload, and requires the visible label. */
  "data-demo": true;
}

/** The excerpt, its quoted passages marked; when the run found no signature, the empty line says so. */
function Excerpt({ title, lines, quotes, unsigned }: Readonly<DocumentExcerpt>) {
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 font-display font-semibold">{title}</p>
      {lines.map((line) => (
        <p key={line} className="m-0">
          <MarkedText quotes={quotes}>{line}</MarkedText>
        </p>
      ))}
      {unsigned ? (
        <p className="m-0 mt-4 w-fit border-b-2 border-dashed border-danger pb-1 text-body-sm text-fg-secondary">
          {unsigned}
        </p>
      ) : null}
    </div>
  );
}

/** The first screen and the example under it: the one part of the home that needs the browser, since the open tab ends the title. */
export function HomeOpening({
  title,
  lead,
  children,
  label,
  labels,
  examples,
  "data-demo": demo,
}: Readonly<HomeOpeningProps>) {
  // @ephemeral: the example looked at on a public home, not a view of the page someone links to
  const [open, setOpen] = useState(examples[0].id);
  const shown = examples.find((example) => example.id === open) ?? examples[0];
  const pairs = examples.map(({ excerpt, ...example }) => ({ ...example, given: <Excerpt {...excerpt} /> }));
  return (
    <>
      <PageHero
        backdrop="none"
        title={
          <span className="lg:text-display-2xl lg:font-bold">
            {title} <span className="inline-block text-accent">{shown.word}</span>
          </span>
        }
        lead={lead}
        stack
      >
        {children}
      </PageHero>
      <Page className="pt-10 lg:pt-12">
        {/* `#bail`: where older links to the sample lease land, and how the deployment check knows this home. */}
        <div id="bail" data-demo={demo} className="scroll-mt-(--kz-anchor-offset)">
          <GivenReceived
            id="proof"
            className="scroll-mt-(--kz-anchor-offset)"
            label={label}
            labels={labels}
            examples={pairs}
            value={shown.id}
            onValueChange={setOpen}
            caption={shown.caption}
          />
        </div>
      </Page>
    </>
  );
}
