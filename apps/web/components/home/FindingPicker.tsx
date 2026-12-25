"use client";

import { Tabs } from "@krizaka/ui/tabs";
import type { ReactNode } from "react";

export interface PickedFinding {
  id: string;
  title: string;
  detail: string;
  /** The finding's pair, drawn by the server. */
  pair: ReactNode;
}

/** One reading, its findings: pick one, see its pair. The one part of the home that needs the browser. */
export function FindingPicker({ label, findings }: Readonly<{ label: string; findings: readonly PickedFinding[] }>) {
  return (
    // @ephemeral: the finding looked at in the home's illustration, not a view of the page someone links to
    <Tabs.Root
      orientation="vertical"
      defaultValue={findings[0]?.id}
      className="gap-x-10 gap-y-8 max-lg:data-[orientation=vertical]:flex-col"
    >
      <Tabs.List aria-label={label} className="gap-0 lg:w-[23rem] lg:shrink-0 lg:self-start">
        {findings.map((f) => (
          <Tabs.Trigger
            key={f.id}
            value={f.id}
            className="-ml-3 h-auto flex-col items-start gap-1 whitespace-normal rounded-sm py-4 pl-3 pr-5 text-left"
          >
            <span className="font-display text-title-md">{f.title}</span>
            <span className="text-body-sm font-normal text-fg-secondary">{f.detail}</span>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {findings.map((f) => (
        <Tabs.Content key={f.id} value={f.id}>
          {f.pair}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
