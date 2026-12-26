import { sharedElementStyle } from "@krizaka/ui/motion";

/** The transition name a document's name carries from its row to its page's title, so the one becomes the other (krizaka-internal#8351). */
export const documentNameStyle = (id: string) => sharedElementStyle(`document-${id}`);
