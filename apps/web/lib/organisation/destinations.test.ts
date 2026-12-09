import { describe, expect, it } from "vitest";

import { documentDestinations, placementOf } from "./destinations";

const collections = [
  { id: "c1", name: "Baux" },
  { id: "c2", name: "QA2 Collection B" },
];
const folders = [
  { id: "f1", name: "2026", collectionId: "c1" },
  { id: "f2", name: "QA2 Dossier B", collectionId: "c2" },
  { id: "f3", name: "Orphan", collectionId: "gone" },
];

describe("where a document can be moved (krizaka-internal#4135)", () => {
  it("lists each collection, then the folders of every collection under it — never only the current one's", () => {
    expect(documentDestinations(collections, folders)).toEqual([
      { value: "c1|", collectionId: "c1", folderId: null, collection: "Baux", folder: null },
      { value: "c1|f1", collectionId: "c1", folderId: "f1", collection: "Baux", folder: "2026" },
      { value: "c2|", collectionId: "c2", folderId: null, collection: "QA2 Collection B", folder: null },
      { value: "c2|f2", collectionId: "c2", folderId: "f2", collection: "QA2 Collection B", folder: "QA2 Dossier B" },
    ]);
  });

  it("offers no « default collection » entry of its own: the default collection is listed by its name", () => {
    expect(documentDestinations(collections, []).map((d) => d.value)).toEqual(["c1|", "c2|"]);
  });

  it("reads a chosen value back into the placement the route takes", () => {
    expect(placementOf("c2|f2")).toEqual({ collectionId: "c2", folderId: "f2" });
    expect(placementOf("c1|")).toEqual({ collectionId: "c1", folderId: null });
  });
});
