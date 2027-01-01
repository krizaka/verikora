import type { Kind, Scope } from "@krizaka/settings";

/**
 * The scopes and the kinds of a setting, for the client files: `@krizaka/settings` has the same values, and brings the company's whole
 * record with them (krizaka-internal#8162). The types are its own: a scope or a kind it adds or renames stops the build here.
 */
export const SCOPE_NAME: { readonly [S in Scope]: S } = { global: "global", workspace: "workspace", user: "user" };
export const KIND_NAME: { readonly [K in Kind]: K } = {
  flag: "flag",
  integer: "integer",
  choice: "choice",
  bilingual: "bilingual",
  text: "text",
  subset: "subset",
};
