import { ANALYSIS_STATUS, type CheckProgress } from "@verikora/core";
import { useEffect, useState, useSyncExternalStore } from "react";

import type { DocumentFacts } from "./document-view-model";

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

type Running = DocumentFacts["runningStudio"];

export interface ReportArrival {
  /** The check whose steps are shown: the one that runs, then, for a moment, the one that has just brought its report. */
  followed: CheckProgress["analysis"];
  /** The report is there and keeps its room, unseen, while the last step is ticked. */
  held: boolean;
  /** The report has just arrived: it makes its entrance, once. */
  arrived: boolean;
}

const followedOf = (running: Running, ended: Running): ReportArrival["followed"] => {
  if (running) {
    return { studio: running, status: ANALYSIS_STATUS.running };
  }
  return ended ? { studio: ended, status: ANALYSIS_STATUS.succeeded } : null;
};

/**
 * A report that arrives while the person watches its check (krizaka-internal#8351): the last step is ticked, then the report enters.
 * A report already there when the page opens, a check that failed and a check that left the shown report unchanged are no arrival.
 * Under reduced motion no step is held: the report is there at once.
 */
export function useReportArrival(running: Running, reportId: string | null): ReportArrival {
  const lessMotion = useLessMotion();
  const [seen, setSeen] = useState({ running, reportId, ended: null as Running, ticked: false });
  if (seen.running !== running || seen.reportId !== reportId) {
    const isNew = reportId !== null && reportId !== seen.reportId;
    setSeen({ running, reportId, ended: isNew ? seen.running : null, ticked: false });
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
