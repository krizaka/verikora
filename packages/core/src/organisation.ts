import { parseTagsParam } from "@krizaka/organize/contract";

import { DOCUMENT_KINDS, DOCUMENT_STATUSES, RESULT_STATES, type ResultState } from "./vocabulary";

type DocumentKind = (typeof DOCUMENT_KINDS)[number];
type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** The pure rules of the organisation (ADR-0007): names, tag colours, the `tags` filter, the paths, the delete choice. */
// @fixed: the length of the name columns and of the field in the UI
export const NAME_MAX = 80;
export { isId, parseTagsParam, TAG_COLORS, tagsHref, toggleTag, type TagColor } from "@krizaka/organize/contract";

/** The filters of a library view: all of them live in the URL (`?tags=…&kind=…&status=…`), so back, forward, refresh and a shared link keep them. */
export interface ViewState {
  tags: string[];
  kind: DocumentKind | null;
  status: DocumentStatus | null;
  /** The result of the latest check (`?state=to_review`: « À regarder »). */
  state: ResultState | null;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseLibraryView(search: {
  tags?: string | string[];
  kind?: string | string[];
  status?: string | string[];
  state?: string | string[];
}): ViewState {
  const kind = one(search.kind);
  const status = one(search.status);
  const state = one(search.state);
  return {
    tags: parseTagsParam(search.tags),
    kind: (DOCUMENT_KINDS as readonly string[]).includes(kind ?? "") ? (kind as DocumentKind) : null,
    status: (DOCUMENT_STATUSES as readonly string[]).includes(status ?? "") ? (status as DocumentStatus) : null,
    state: (RESULT_STATES as readonly string[]).includes(state ?? "") ? (state as ResultState) : null,
  };
}

export function libraryViewHref(path: string, view: ViewState): string {
  const query = [
    view.tags.length ? `tags=${view.tags.join(",")}` : "",
    view.kind ? `kind=${view.kind}` : "",
    view.status ? `status=${view.status}` : "",
    view.state ? `state=${view.state}` : "",
  ]
    .filter(Boolean)
    .join("&");
  return query ? `${path}?${query}` : path;
}

/** The document status each result state stands for: « À regarder » is a latest check that asks for attention. */
const STATE_STATUS: Record<ResultState, DocumentStatus> = { to_review: "attention" };

/** Keeps the documents that match the kind, the status and the result asked for (the tags are filtered in SQL). */
export function applyFilters<T extends { kind: string; status: string; readingRefused?: unknown }>(
  docs: readonly T[],
  view: ViewState,
): T[] {
  return docs.filter(
    (d) =>
      (!view.kind || d.kind === view.kind) &&
      (!view.status || d.status === view.status) &&
      (!view.state || d.status === STATE_STATUS[view.state] || isReadingRefused(d)),
  );
}

/** A document whose reading failed its check (VER-019) waits for a human: it is listed with « À regarder » whatever its status. */
const isReadingRefused = (d: { readingRefused?: unknown }): boolean => d.readingRefused != null;
