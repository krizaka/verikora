import { isListed } from "./listed";
import { type PageId, pagePath } from "./site";

/**
 * The public menu, in one place: structure only (the words are `chrome.nav.<id>`). The home's three sections, the docs and
 * the prices; the home itself through the mark, sign-in through the bar's action, the legal pages through the footer.
 */
export const MENU = [
  { id: "bail", page: "home", hash: "#bail" },
  { id: "documents", page: "home", hash: "#documents" },
  { id: "limites", page: "home", hash: "#limites" },
  { id: "docs", page: "docs", hash: "" },
  { id: "pricing", page: "pricing", hash: "" },
] as const satisfies readonly { id: string; page: PageId; hash: string }[];

export type MenuId = (typeof MENU)[number]["id"];

/** The items the bar shows: a page that is parked or held (lib/listed.ts) is not offered. */
export const menuItems = () => MENU.filter((m) => isListed(m.page));

/** Where a menu item leads in a language. */
export const menuHref = (locale: "en" | "fr", item: (typeof MENU)[number]): string =>
  `${pagePath(locale, item.page)}${item.hash}`;

/** The sign-in page, the bar's action. */
export const signInPath = (locale: "en" | "fr"): string => `/${locale}/sign-in`;

/** The home's anchors the menu points to: each must be an id on the home page. */
export const HOME_ANCHORS = MENU.filter((m) => m.hash).map((m) => m.hash.slice(1));
