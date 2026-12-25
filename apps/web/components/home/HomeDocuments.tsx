import { Section } from "@krizaka/ui/page";
import type { ReactNode } from "react";

import type { Messages } from "@/lib/i18n";

import { SentenceRows } from "./SentenceRows";

/**
 * Where the documents are and what each app does with them, in sentences: the recordings of the apps at work come later.
 * `children`: the line that ends the section, under its note.
 */
export function HomeDocuments({
  words,
  children,
}: Readonly<{ words: Messages["publicHome"]["documents"]; children: ReactNode }>) {
  return (
    <Section id="documents" title={words.title} lead={words.lead}>
      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">
        <SentenceRows title={words.web} items={[words.web1, words.web2]} />
        <SentenceRows title={words.report} items={[words.report1]} />
        <SentenceRows title={words.mac} items={[words.mac1, words.mac2]} />
        <SentenceRows title={words.phone} items={[words.phone1]} />
      </div>
      <p className="m-0 mt-8 text-body-sm text-fg-secondary">{words.note}</p>
      {children}
    </Section>
  );
}
