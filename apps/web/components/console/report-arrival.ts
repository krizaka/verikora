import { type Analysis, ANALYSIS_STATUS, type CheckProgress, type Studio } from "@verikora/core";
import { useEffect, useState, useSyncExternalStore } from "react";

// @fixed: the time the eye needs to see the last step ticked (the Stepper fills its connector in 700 ms); a motion, not a business value
export const TICK_MS = 700;

const LESS_MOTION = "(prefers-reduced-motion: reduce)";
const subscribe = (onChange: () => void) => {
  const query = globalThis.matchMedia?.(LESS_MOTION);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
};
const useLessMotion = () =>
  useSyncExternalStore(
    subscribe,
    () => globalThis.matchMedia?.(LESS_MOTION).matches ?? false,
    () => false,
  );

type Check = Pick<Analysis, "id" | "studio" | "status">;

export interface ReportArrival {
  /** The check whose steps are shown: the one that runs, then, for a moment, the one that has just brought its report. */
  followed: CheckProgress["analysis"];
  /** The report is there and keeps its room, unseen, while the last step is ticked. */
  held: boolean;
  /** The report has just arrived: it makes its entrance, once. */
  arrived: boolean;
}

const followedOf = (running: Studio | null, ended: Studio | null): ReportArrival["followed"] => {
  if (running) {
    return { studio: running, status: ANALYSIS_STATUS.running };
  }
  return ended ? { studio: ended, status: ANALYSIS_STATUS.succeeded } : null;
};

/**
 * A report that arrives while the person watches its check (krizaka-internal#8351): the last step is ticked, then the report enters.
 * Only the report of a check seen running here arrives: not one already there when the page opens or shown by another address, nor
 * the one that stays when a check fails. Under reduced motion no step is held: the report is there at once.
 */
export function useReportArrival({
  checks,
  running,
  shown,
}: Readonly<{ checks: readonly Check[]; running: Studio | null; shown: Check | undefined }>): ReportArrival {
  const lessMotion = useLessMotion();
  const shownId = shown?.id ?? null;
  const runningIds = checks.filter((c) => c.status === ANALYSIS_STATUS.running).map((c) => c.id);
  const [seen, setSeen] = useState({ runningIds, shownId, ended: null as Studio | null, ticked: false });
  if (seen.shownId !== shownId || seen.runningIds.join() !== runningIds.join()) {
    const arrives = shown && shownId !== seen.shownId && seen.runningIds.includes(shown.id);
    setSeen({ runningIds, shownId, ended: arrives ? shown.studio : null, ticked: false });
  }
  const held = seen.ended !== null && running === null && !seen.ticked && !lessMotion;
  useEffect(() => {
    if (!held) {
      return;
    }
    const timer = setTimeout(() => setSeen((s) => ({ ...s, ticked: true })), TICK_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return {
    followed: followedOf(running, held ? seen.ended : null),
    held,
    arrived: seen.ended !== null && !held,
  };
}
