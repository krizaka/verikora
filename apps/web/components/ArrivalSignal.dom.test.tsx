// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const signalArrival = vi.hoisted(() => vi.fn());
vi.mock("@krizaka/visits/arrival", () => ({ signalArrival }));

import { ArrivalSignal } from "./ArrivalSignal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("signals the arrival once the page is shown, for the public address only, and shows nothing", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<ArrivalSignal />));
  act(() => root.render(<ArrivalSignal />));
  expect(signalArrival.mock.calls).toEqual([["www.verikora.com", expect.any(Date)]]);
  expect(host.innerHTML).toBe("");
  act(() => root.unmount());
});
