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
 * Whether the check shown has just ended on this page: it was seen running here, and now it is the one on screen. A check already
 * there when the page opens, or shown by another address, has not; it stops being so when another check starts or ends.
 */
export function useJustEnded(checks: readonly Check[], shown: Check | undefined): boolean {
  const shownId = shown?.id ?? null;
  const runningIds = checks.filter((c) => c.status === ANALYSIS_STATUS.running).map((c) => c.id);
  const [seen, setSeen] = useState({ runningIds, shownId, ended: false });
  if (seen.shownId !== shownId || seen.runningIds.join() !== runningIds.join()) {
    const ended = shownId !== null && shownId !== seen.shownId && seen.runningIds.includes(shownId);
    setSeen({ runningIds, shownId, ended });
  }
  return seen.ended;
}

/**
 * A report that arrives while the person watches its check (krizaka-internal#8351): the last step is ticked, then the report enters.
 * When a check fails, the report before it stays as it is. Under reduced motion no step is held: the report is there at once.
 */
export function useReportArrival({
  checks,
  running,
  shown,
}: Readonly<{ checks: readonly Check[]; running: Studio | null; shown: Check | undefined }>): ReportArrival {
  const lessMotion = useLessMotion();
  const ended = useJustEnded(checks, shown) && shown ? shown : null;
  const endedId = ended?.id ?? null;
  const [tickedId, setTickedId] = useState<string | null>(null);
  const held = endedId !== null && running === null && tickedId !== endedId && !lessMotion;
  useEffect(() => {
    if (!held) {
      return;
    }
    const timer = setTimeout(() => setTickedId(endedId), TICK_MS);
    return () => clearTimeout(timer);
  }, [held, endedId]);
  return {
    followed: followedOf(running, held && ended ? ended.studio : null),
    held,
    arrived: ended !== null && !held,
  };
}
