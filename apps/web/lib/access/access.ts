import { ACCESS, type Access, ACCESS_CLOSED, type Door, doorOpen, parseAccess } from "@krizaka/auth";

import { refuse } from "../http";

export { ACCESS_CLOSED, DOOR } from "@krizaka/auth";

type Source = Record<string, string | undefined>;

/** Who may use this deployment (`APP_ACCESS`, krizaka-internal#8029): an absent or misspelt value is `closed`. Read at each request, never baked. */
export const accessNow = (source: Source = process.env): Access => parseAccess(source.APP_ACCESS);

/** Nobody uses the product here, administrators included: the public pages alone. */
export const productClosed = (source: Source = process.env): boolean => accessNow(source) === ACCESS.closed;

/**
 * The second lock (the first is the proxy's): each way in refuses by itself, 403 `ACCESS_CLOSED`, before it reads anything. The settings
 * (`signup.open`, `app.maintenance`) come after it: they only narrow what the access lets in.
 */
export function assertAccess(door: Door, source: Source = process.env): void {
  if (!doorOpen(accessNow(source), door)) {
    throw refuse(403, ACCESS_CLOSED, "This product is not open yet");
  }
}
