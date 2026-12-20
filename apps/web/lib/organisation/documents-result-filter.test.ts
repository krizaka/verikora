import type { DocumentSummary } from "@verikora/core";
import { describe, expect, it } from "vitest";

import { wearingAll } from "./bookmarks";
import { applyFilters, parseLibraryView } from "./rules";

const doc = (id: string, status: DocumentSummary["status"]) => ({ id, status, kind: "lease" }) as DocumentSummary;
const DOCS = [doc("d1", "attention"), doc("d2", "checked"), doc("d3", "attention"), doc("d4", "blocking")];
const TAG_ID = "11111111-1111-4111-8111-111111111111";
const TAG = { id: TAG_ID, name: "Urgent", color: "red" as const };
const BY_DOCUMENT = { d1: [TAG], d2: [TAG], d3: [], d4: [TAG] };

/** What « Tous les documents » does with the address: the tags first (wearingAll), then the result (applyFilters). */
const listed = (search: { tags?: string; state?: string }) => {
  const view = parseLibraryView(search);
  const ids = wearingAll(["d1", "d2", "d3", "d4"], BY_DOCUMENT, view.tags);
  return applyFilters(
    DOCS.filter((d) => ids.includes(d.id)),
    view,
  ).map((d) => d.id);
};

describe("?state=to_review on « Tous les documents »", () => {
  it("returns exactly the documents whose latest check is « À regarder »", () => {
    expect(listed({ state: "to_review" })).toEqual(["d1", "d3"]);
  });
  it("combined with ?tags=, keeps the documents that are both", () => {
    expect(listed({ tags: TAG_ID, state: "to_review" })).toEqual(["d1"]);
  });
  it("ignores an unknown state", () => {
    expect(listed({ state: "everything" })).toEqual(["d1", "d2", "d3", "d4"]);
  });
});

describe("a refused reading is listed « À regarder » with the failed check (VER-019)", () => {
  const refused = {
    verdict: "refused" as const,
    reason: "TOTALS_DO_NOT_ADD",
    label: "total" as const,
    found: 5149,
    expected: 5749,
  };
  const photo = { id: "p1", status: "stored", kind: "invoice", readingRefused: refused } as unknown as DocumentSummary;
  const all = [...DOCS, photo];

  it("keeps the refused photo with the documents to look at, and names the failed check on it", () => {
    const view = parseLibraryView({ state: "to_review" });
    const kept = applyFilters(all, view);
    expect(kept.map((d) => d.id)).toEqual(["d1", "d3", "p1"]);
    expect(kept.at(-1)?.readingRefused).toEqual(refused);
  });

  it("is not in the list of documents without the filter removed, and a trusted one is not listed", () => {
    const trusted = { ...photo, id: "p2", readingRefused: null } as unknown as DocumentSummary;
    expect(applyFilters([photo, trusted], parseLibraryView({ state: "to_review" })).map((d) => d.id)).toEqual(["p1"]);
  });
});
