import { queryKeys } from "@verikora/core";
import { describe, expect, it } from "vitest";

import { afterDeletionPath, refreshedAfterDeletion } from "./document-deletion";

const place = { libraryId: "l1", collectionId: "c1" };

describe("a deleted document (krizaka-internal#4135)", () => {
  it("leads back to the collection it was in, or to the library's home when its place is unknown", () => {
    expect(afterDeletionPath("fr", place)).toBe("/fr/app/library/l1/c1");
    expect(afterDeletionPath("en", null)).toBe("/en/app");
  });

  it("refreshes the document lists and the other documents, never a query of the deleted one (no 404 GET)", () => {
    const refreshed = refreshedAfterDeletion("d1");
    expect(refreshed({ queryKey: queryKeys.documents() })).toBe(true);
    expect(refreshed({ queryKey: queryKeys.document("d2") })).toBe(true);
    expect(refreshed({ queryKey: queryKeys.document("d1") })).toBe(false);
    expect(refreshed({ queryKey: [...queryKeys.document("d1"), "report", "a1", "fr"] })).toBe(false);
  });
});
