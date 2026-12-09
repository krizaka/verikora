/**
 * Where a document can be moved (krizaka-internal#4135): every collection of the owner (its root), each followed by its own
 * folders — a folder of another collection is a destination too. The default collection is listed by its name, never as a
 * second « default » entry. A destination is one value (`<collection>|<folder>`), read back into the placement the route takes.
 */
export interface Destination {
  value: string;
  collectionId: string;
  folderId: string | null;
  collection: string;
  folder: string | null;
}

const SEPARATOR = "|";

export function documentDestinations(
  collections: readonly { id: string; name: string }[],
  folders: readonly { id: string; name: string; collectionId?: string }[],
): Destination[] {
  return collections.flatMap((c) => [
    { value: `${c.id}${SEPARATOR}`, collectionId: c.id, folderId: null, collection: c.name, folder: null },
    ...folders
      .filter((f) => f.collectionId === c.id)
      .map((f) => ({
        value: `${c.id}${SEPARATOR}${f.id}`,
        collectionId: c.id,
        folderId: f.id,
        collection: c.name,
        folder: f.name,
      })),
  ]);
}

export function placementOf(value: string): { collectionId: string; folderId: string | null } {
  const [collectionId = "", folderId = ""] = value.split(SEPARATOR);
  return { collectionId, folderId: folderId || null };
}
