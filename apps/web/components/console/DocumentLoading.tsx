"use client";

import { DetailLayout } from "@krizaka/ui/detail-layout";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";

import { documentNameStyle, keptDocumentName } from "./document-name";
import { SegmentLoading } from "./SegmentStates";

/**
 * A document on its way. Opened from its row, its name is already the title, where the page will draw its own, so the name goes from
 * the one to the other through the wait (krizaka-internal#8351); otherwise the page's skeleton, given as children, stands alone.
 */
export function DocumentLoading({ children }: Readonly<{ children: ReactNode }>) {
  const { id } = useParams<{ id?: string }>();
  const name = id ? keptDocumentName(id) : null;
  if (!id || name === null) {
    return children;
  }
  return (
    <DetailLayout
      back={<span className="min-h-11" />}
      eyebrow={"\u00a0"}
      title={
        <span className="inline-block" style={documentNameStyle(id)}>
          {name}
        </span>
      }
    >
      <SegmentLoading shape="detail" titled />
    </DetailLayout>
  );
}
