import { localDay } from "@krizaka/intl";
import { krizakaFetch } from "@krizaka/query";
import {
  type DocumentKind,
  documentView,
  ExtractionNotReady,
  type Jurisdiction,
  waitForExtraction,
} from "@verikora/core";
import { z } from "zod";

import { afterUpload, typeNamedByPerson } from "@/lib/check-flow";
import { LAW_TIME_ZONE, rulesetId } from "@/lib/rulesets";

import { refusalCode } from "./upload";

/** What happened after a drop: the check started, the report tab must ask (nothing sure), or the engine refused it (a code the tab shows). */
export interface StartOutcome {
  started: boolean;
  refused: string | null;
  /** A lease was recognised and several territories are offered: the page asks the territory (its law is not guessed). */
  askTerritory?: boolean;
}

type Fetcher = typeof krizakaFetch;

/** The document once its text is read: the upload answered 202, the text comes after the answer (verikora#21). */
const readDocument = (id: string, fetcher: Fetcher) =>
  waitForExtraction(() =>
    fetcher(`/api/documents/${id}`, { schema: z.object({ document: documentView }) }).then((r) => r.document),
  );

/** The type to check a stored document again under: the one a person named, or `other` when that is not known (or cannot be read). */
export async function namedTypeOf(
  id: string,
  stored: DocumentKind,
  fetcher: Fetcher = krizakaFetch,
): Promise<DocumentKind> {
  try {
    const document = await readDocument(id, fetcher);
    // Erased after its check, its reading is gone with its text; the server starts no run on it (its result is reused, or NOT_KEPT).
    if (document.purged) return stored;
    return typeNamedByPerson(stored, document.insight?.understanding ?? null);
  } catch {
    // Not read, so not known: the page asks, or says why the text could not be read (`startIfSure` reads it again).
    return "other";
  }
}

/**
 * Once a file landed: reads what Verikora understood of it, starts the check when the kind is sure (`afterUpload`), and keeps
 * the refusal's code for the report tab instead of dropping it. One path for the task page and the library's drop-anywhere.
 * `now` is the moment of the drop: the check is dated on its day in Québec (verikora#309).
 */
export async function startIfSure(
  id: string,
  requested: DocumentKind | "auto",
  jurisdictions: readonly Jurisdiction[],
  now: Date,
  fetcher: Fetcher = krizakaFetch,
  offered: readonly string[] | null = null,
): Promise<StartOutcome> {
  let start = null;
  let askTerritory = false;
  try {
    const document = await readDocument(id, fetcher);
    const plan = afterUpload({
      requested,
      insight: document.insight?.understanding ?? null,
      jurisdictions,
      asOf: localDay(now, LAW_TIME_ZONE),
    });
    start = plan.start;
    askTerritory = plan.askTerritory === true;
  } catch (error) {
    // A text that could not be read says why; otherwise nothing is sure: the report tab asks for the kind itself.
    if (error instanceof ExtractionNotReady && error.reason) return { started: false, refused: error.reason };
    // The person named the kind: their word is enough when the reading is not there (krizaka-internal#3981).
    if (requested !== "auto")
      start = afterUpload({ requested, insight: null, jurisdictions, asOf: localDay(now, LAW_TIME_ZONE) }).start;
  }
  if (!start) return { started: false, refused: null, ...(askTerritory ? { askTerritory } : {}) };
  // A check the account is not offered is never launched (it can only fail): the report tab says which roles offer it.
  const ruleset = "ruleset" in start ? start.ruleset : undefined;
  if (offered && ruleset && !offered.map(rulesetId).includes(rulesetId(ruleset))) {
    return { started: false, refused: "FLOW_NOT_OFFERED" };
  }
  try {
    await fetcher(`/api/documents/${id}`, { method: "POST", json: start });
    return { started: true, refused: null };
  } catch (error) {
    return { started: false, refused: refusalCode(error) };
  }
}
