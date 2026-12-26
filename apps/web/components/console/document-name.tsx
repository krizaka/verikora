import { sharedElementStyle } from "@krizaka/ui/motion";

/** The transition name a document's name carries from its row to its page's title, so the one becomes the other (krizaka-internal#8351). */
export const documentNameStyle = (id: string) => sharedElementStyle(`document-${id}`);

/** The document's name as the title of its page: while it loads (`DocumentLoading`) and once it is there (`DocumentView`). */
export function DocumentTitle({ id, name }: Readonly<{ id: string; name: string }>) {
  return (
    <span className="inline-block max-w-full min-w-0" style={documentNameStyle(id)}>
      {name}
    </span>
  );
}

// The last document name the person had on screen: written by a click or an effect, so in the browser only, never on the server.
let last: { id: string; name: string } | null = null;

/** Keeps the name on screen for the page that loads next: its row's name when it is opened, then its title from tab to tab. */
export const keepDocumentName = (id: string, name: string) => {
  last = { id, name };
};
/** The name to show while this document loads, or null when the person did not come from it (a reload, a shared link). */
export const keptDocumentName = (id: string) => (last?.id === id ? last.name : null);
