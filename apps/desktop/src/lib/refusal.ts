import { BATCH_ROW_ERROR } from "@verikora/core";

import type { useI18n } from "../i18n";
import type { Refused } from "./prepare";

type T = ReturnType<typeof useI18n>["t"];

/** Why a document did not become a check, in the person's words. */
export function refusalText(refused: Pick<Refused, "reason" | "megabytes">, t: T): string {
  const { reason } = refused;
  switch (reason) {
    case "paywall":
      return t("check.paywall");
    case "law":
      return t("check.law");
    case "feature":
      return t("check.feature");
    case "unreadable":
      return t("check.readFailed");
    case "failed":
      return t("check.startFailed");
    case "tooLarge":
      return t("preflight.tooLarge", { megabytes: refused.megabytes ?? 0 });
    default:
      return t(`preflight.${reason}`);
  }
}

/** Why a row of a batch did not run. The Mac app writes the list itself, so a law nobody named is set in the profile, never in a column. */
export const rowProblem = (error: string | null, t: T): string | undefined =>
  error?.split(",").includes(BATCH_ROW_ERROR.lawNotNamed) ? t("check.law") : (error ?? undefined);
