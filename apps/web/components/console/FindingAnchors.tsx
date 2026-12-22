"use client";

import { type ReactNode, useEffect, useRef } from "react";

import { anchorFindingCards, type FindingAnchor } from "@/lib/finding-anchors";

/** Wraps a drawn report so that each finding card carries its anchor id once the page is there (the layout is untouched: the wrapper is `contents`). */
export function FindingAnchors({
  findings,
  children,
}: Readonly<{ findings: readonly FindingAnchor[]; children: ReactNode }>) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (root.current) {
      anchorFindingCards(root.current, findings);
    }
  });
  return (
    <div ref={root} className="contents">
      {children}
    </div>
  );
}
