import { libraryPath } from "./organisation/rules";

/**
 * Once a document is deleted (krizaka-internal#4135): the page leads back to the collection it was in (the home when its place
 * is unknown), and refreshes every document query but the deleted one's — refreshing those would ask for a gone id (404).
 */
export function afterDeletionPath(locale: string, place: { libraryId: string; collectionId: string } | null): string {
  return place ? libraryPath(locale, place.libraryId, place.collectionId) : `/${locale}/app`;
}

/** The predicate of `invalidateQueries`: true for the lists and the other documents, false under `["documents", id]`. */
export const refreshedAfterDeletion =
  (id: string) =>
  ({ queryKey }: { queryKey: readonly unknown[] }): boolean =>
    queryKey[1] !== id;
