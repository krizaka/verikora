"use client";

import { signalArrival } from "@krizaka/visits/arrival";
import { useEffect } from "react";

import { SITE_HOST } from "@/lib/site";

/** Signals the arrival of a person on www.verikora.com to the visit counter, once; the development address sends nothing. */
export function ArrivalSignal() {
  useEffect(() => signalArrival(SITE_HOST, new Date()), []);
  return null;
}
