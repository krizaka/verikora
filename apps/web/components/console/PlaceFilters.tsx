"use client";

import { type ActiveFilter, FilterBar, FilterMenu } from "@krizaka/ui/filter-bar";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { type ItemKind, type TagOption, TagsDialog } from "@/components/console/OrganisationActions";
import { useSay } from "@/lib/i18n-client";
import { libraryViewHref, type ViewState } from "@/lib/organisation/rules";
import { pluralKey } from "@/lib/plural";

/** The one option of the menu while the library has no tag: it opens the place's tags dialog instead of filtering. */
const CREATE = "__create__";

/** The place whose tags dialog the « Créer une étiquette » entry opens (a collection or a folder, with the tags it wears). */
export type PlaceTags = { kind: ItemKind; id: string; tags: TagOption[]; current: string[] };

type Say = ReturnType<typeof useSay>["say"];

/** The result filter in force as a removable chip (« Résultat : À regarder »). */
const resultChip = (say: Say, state: NonNullable<ViewState["state"]>, onRemove: () => void): ActiveFilter => ({
  id: `state:${state}`,
  label: say("organisation.resultChip", { label: say("organisation.resultToReview") }),
  onRemove,
});

/** The result menu: one choice today, « À regarder » (`?state=to_review`); unticking it clears the filter. */
function ResultMenu({
  state,
  onChange,
}: Readonly<{ state: ViewState["state"]; onChange: (s: ViewState["state"]) => void }>) {
  const { say } = useSay();
  return (
    <FilterMenu
      label={say("organisation.filterResult")}
      options={[{ value: "to_review", label: say("organisation.resultToReview") }]}
      value={state ? [state] : []}
      onValueChange={(values) => onChange(values.includes("to_review") ? "to_review" : null)}
    />
  );
}

/**
 * The tags of a place as a filter bar (the UX review's Y7): a menu of the tags, the ones in force as removable chips, « Effacer le
 * filtre », the count of files — the `?tags=` of the address, as before (the URL is the state: a filtered place is a link, Back undoes a tag).
 */
export function PlaceFilters({
  tags,
  selected,
  path,
  view,
  count,
  place,
  withResult = false,
  announceCount = true,
}: Readonly<{
  tags: { id: string; name: string }[];
  selected: string[];
  path: string;
  view: ViewState;
  count: number;
  place?: PlaceTags;
  /** Offers the result filter (`?state=to_review`, « À regarder »): the documents list only. */
  withResult?: boolean;
  /** Whether the bar announces the count: false when the list under it already does (a count read twice is noise). */
  announceCount?: boolean;
}>) {
  const { say } = useSay();
  const [creating, setCreating] = useState(false);
  const router = useRouter();
  const push = (next: ViewState) => router.push(libraryViewHref(path, next), { scroll: false });
  const go = (ids: string[]) => push({ ...view, tags: ids });
  const goState = (state: ViewState["state"]) => push({ ...view, state });
  const active: ActiveFilter[] = selected.flatMap((id) => {
    const tag = tags.find((t) => t.id === id);
    return tag ? [{ id: `tag:${id}`, label: tag.name, onRemove: () => go(selected.filter((x) => x !== id)) }] : [];
  });
  if (view.state) {
    active.push(resultChip(say, view.state, () => goState(null)));
  }
  const options =
    tags.length === 0 && place
      ? [{ value: CREATE, label: say("organisation.createTag") }]
      : tags.map((t) => ({ value: t.id, label: t.name }));
  const choose = (ids: string[]) => (ids.includes(CREATE) ? setCreating(true) : go(ids));
  return (
    <>
      <FilterBar
        label={say("organisation.filterTags")}
        active={active}
        onClearAll={() => push({ ...view, tags: [], state: null })}
        clearLabel={say("organisation.clearTags")}
        removeLabel={(label) => say("organisation.removeTag", { label })}
        results={announceCount ? say(pluralKey("organisation.files", count), { count }) : undefined}
        data-testid="place-filters"
      >
        {options.length > 0 ? (
          <FilterMenu
            label={say("organisation.filterTags")}
            options={options}
            value={selected}
            onValueChange={choose}
          />
        ) : null}
        {withResult ? <ResultMenu state={view.state} onChange={goState} /> : null}
      </FilterBar>
      {creating && place ? (
        <TagsDialog
          kind={place.kind}
          id={place.id}
          tags={place.tags}
          current={place.current}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}
