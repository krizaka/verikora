import { cn } from "@krizaka/ui/cn";
import { FindingCard } from "@krizaka/ui/product-page";
import type { ReactNode } from "react";

import type { Messages } from "@/lib/i18n";
import { type HomeFinding, LEASE_LANGUAGE } from "@/lib/public-home";

type PairWords = Messages["publicHome"]["pair"];

/** The quoted words of a line, marked as the app marks a passage (`.ym-passage`). */
function Passage({ line, quote }: Readonly<{ line: string; quote: string | null }>) {
  const at = quote ? line.indexOf(quote) : -1;
  if (!quote || at < 0) {
    return line;
  }
  return (
    <>
      {line.slice(0, at)}
      <mark className="ym-passage text-inherit">{quote}</mark>
      {line.slice(at + quote.length)}
    </>
  );
}

/** The small word above each half of the pair: « Donné », « Reçu ». */
function PairLabel({ children, detail }: Readonly<{ children: ReactNode; detail?: ReactNode }>) {
  return (
    <p className="m-0 flex flex-wrap items-baseline gap-x-3 text-body-sm text-fg-secondary">
      <span className="font-semibold text-fg">{children}</span>
      {detail}
    </p>
  );
}

const LINE = {
  plain: "m-0 text-pretty text-body-md text-fg-secondary",
  quoted: "m-0 text-pretty text-body-lg text-fg",
  lead: "m-0 text-pretty font-display text-title-lg font-semibold text-fg-title sm:text-display-sm",
} as const;

/** What was given: lines of the fictional lease, the quoted passage marked, or that there is nothing to quote. `lead`: the quoted line is the figure's headline. */
export function Given({
  words,
  lines,
  quote,
  lead = false,
}: Readonly<{ words: PairWords; lines: readonly string[]; quote: string | null; lead?: boolean }>) {
  const quotedLook = lead ? LINE.lead : LINE.quoted;
  return (
    <div className="flex flex-col gap-5 p-6">
      <PairLabel detail={words.document}>{words.given}</PairLabel>
      <div lang={LEASE_LANGUAGE} className="flex flex-col gap-3">
        {lines.map((line) => (
          <p key={line} className={quote && line.includes(quote) ? quotedLook : LINE.plain}>
            <Passage line={line} quote={quote} />
          </p>
        ))}
      </div>
      {quote ? null : <p className="m-0 border-t border-border-default pt-4 text-body-md text-fg">{words.absent}</p>}
    </div>
  );
}

/** What was received: the verdict in the product's words, the rule, its article; with `explain`, the reading's own sentence. */
export function Received({
  words,
  finding,
  awaitsLawyer,
  explain = false,
  className,
}: Readonly<{
  words: PairWords;
  finding: HomeFinding;
  awaitsLawyer: boolean;
  explain?: boolean;
  className?: string;
}>) {
  const { verdict, title, reference, explanation, explanationLanguage } = finding;
  return (
    <div className={cn("flex flex-col border-t border-border-default pb-2", className)}>
      <div className="px-6 pt-6">
        <PairLabel>{words.received}</PairLabel>
      </div>
      <FindingCard finding={{ verdict, tone: "danger", title, reference }} />
      {explain ? (
        <p lang={explanationLanguage} className="m-0 text-pretty px-6 pb-4 text-body-md text-fg-secondary">
          {explanation}
        </p>
      ) : null}
      {awaitsLawyer ? <p className="m-0 text-pretty px-6 pb-4 text-body-sm text-fg-secondary">{words.lawyer}</p> : null}
    </div>
  );
}
