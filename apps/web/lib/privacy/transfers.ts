import register from "../../../../docs/privacy/transfers.json";

/** One place personal information goes (docs/privacy/transfers.json). `null` or « not stated » = nobody has proven it yet. */
export type TransferEntry = {
  id: string;
  /** The variables that send data there: the transfer is used as soon as one of them is set. */
  env: readonly string[];
  where: string | null;
  retention: string | null;
  agreement: string | null;
};
export type TransferRegister = { entries: readonly TransferEntry[] };

const NOT_STATED = /not stated/i;
const FIELDS = ["where", "retention", "agreement"] as const;

const isStated = (value: string | null): boolean => value !== null && value.trim() !== "" && !NOT_STATED.test(value);

/** The register as shipped. */
export const transferRegister: TransferRegister = register;

/** Set to a value that means something: `none` says that nothing is used. */
const isSet = (value: string | undefined): boolean => !!value?.trim() && value.trim() !== "none";

/** One line per transfer this deployment uses whose place, retention or agreement is empty or « not stated ». */
export function transferProblems(
  env: Record<string, string | undefined>,
  source: TransferRegister = transferRegister,
): string[] {
  return source.entries
    .filter((entry) => entry.env.some((key) => isSet(env[key])))
    .flatMap((entry) => {
      const missing = FIELDS.filter((field) => !isStated(entry[field]));
      return missing.length
        ? [
            `transfer "${entry.id}" is used in production but its ${missing.join(", ")} is not stated (docs/privacy/transfers.json)`,
          ]
        : [];
    });
}
