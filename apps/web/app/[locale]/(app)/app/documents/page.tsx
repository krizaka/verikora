import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { systemClock } from "@/app/system-clock";
import { AllDocuments } from "@/components/console/AllDocuments";
import { pageSession } from "@/lib/access";
import { query } from "@/lib/db";
import { documentsByIds } from "@/lib/documents";
import { asLocale, getDictionary } from "@/lib/i18n";
import { dividers, knownBookmarks, wearingAll, withInherited } from "@/lib/organisation/bookmarks";
import { applyFilters, parseLibraryView } from "@/lib/organisation/rules";
import { placementsOf, recentIds } from "@/lib/organisation/store";
import { KIND } from "@/lib/workspace/decl";
import { workspaceFor } from "@/lib/workspace/service";
import { asTag, asTags } from "@/lib/workspace/tags";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return { title: getDictionary(asLocale((await params).locale)).console.meta.documents };
}

// @fixed: the most the page loads at once; the table pages and filters them on the client, and ⌘K reaches the rest.
const MOST_DOCUMENTS = 500;

/** « Documents » (B2, P14): every document of the account, newest first, whatever its collection — the library's « Tous les documents » view. */
export default async function DocumentsPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tags?: string | string[]; state?: string | string[] }>;
}>) {
  const session = await pageSession();
  if (!session) notFound();
  const owner = session.account.id;
  const locale = asLocale((await params).locale);
  // The bookmarks are the workspace's tags of kind « document » (verikora#339); `?tags=` is the filter, every one asked for must be worn.
  const workspace = workspaceFor({ clock: systemClock });
  const bookmarks = (await workspace.tags.list(owner, KIND.document)).map(asTag);
  const view = parseLibraryView(await searchParams);
  const selected = knownBookmarks(view.tags, bookmarks);
  const recent = await recentIds(query, owner, MOST_DOCUMENTS);
  const own = asTags(await workspace.tags.of(owner, KIND.document, recent));
  // A document also counts for the tags of its collection and of its folder (krizaka-internal#3996).
  const places = await placementsOf(query, owner, recent);
  const collections = [...new Set(Object.values(places).map((p) => p.collectionId))];
  const folders = [...new Set(Object.values(places).flatMap((p) => (p.folderId ? [p.folderId] : [])))];
  const onPlace = {
    ...asTags(await workspace.tags.of(owner, KIND.collection, collections)),
    ...asTags(await workspace.tags.of(owner, KIND.folder, folders)),
  };
  const byDocument = withInherited(own, places, onPlace);
  const path = `/${locale}/app/documents`;
  // `?state=to_review` keeps the documents whose latest check is « À regarder », with the tags asked for.
  const documents = applyFilters(await documentsByIds(owner, wearingAll(recent, byDocument, selected)), view);
  return (
    <AllDocuments
      documents={documents}
      bookmarks={bookmarks}
      selected={selected}
      state={view.state}
      bookmarksByDocument={byDocument}
      path={path}
      tabs={dividers({ bookmarks, ids: recent, tagsByDocument: byDocument, selected, path })}
    />
  );
}
