"use client";

import { BillingIcon, EditIcon, HomeIcon, MoreIcon } from "@krizaka/icons";
import { ChoiceCards } from "@krizaka/ui/account-settings";
import { Button } from "@krizaka/ui/button";
import { List } from "@krizaka/ui/list";
import { PageHeader } from "@krizaka/ui/page-header";
import { Stepper, type StepStatus } from "@krizaka/ui/stepper";
import { DOCUMENT_KINDS, type DocumentKind, type DocumentSummary, type Jurisdiction } from "@verikora/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState } from "react";

import { useAppConfig } from "@/lib/app-config-client";
import { type CatalogueItem, checkHref, jurisdictionsFor } from "@/lib/check-catalogue";
import {
  type CheckRow,
  checkRows,
  type CheckStage,
  eventForUpload,
  FLOW_STEPS,
  flowStep,
  kindOnReupload,
  opensAtOnce,
  reportHref,
} from "@/lib/check-queue";
import { checksTabHref, CONSOLE_ROUTES } from "@/lib/console-nav";
import type { CreditsFigure } from "@/lib/home-b2";
import { useSay } from "@/lib/i18n-client";
import { ROUTE_STATES } from "@/lib/route-state";
import { useRouteState } from "@/lib/use-route-state";

import { CheckCatalogue, CheckPlanStrip } from "./CheckCatalogue";
import { DocumentUploader } from "./DocumentUploader";
import { formatDate } from "./format";
import { namedTypeOf, startIfSure } from "./start-check";

const ICONS: Record<DocumentKind, typeof HomeIcon> = {
  lease: HomeIcon,
  contract: EditIcon,
  invoice: BillingIcon,
  other: MoreIcon,
};

/** « Quel territoire ? » for a lease Verikora recognised, when several territories are offered: its law is the person’s to choose. */
function TerritoryQuestion({
  filename,
  territories,
  disabled,
  onPick,
}: Readonly<{
  filename: string;
  territories: readonly Jurisdiction[];
  disabled: boolean;
  onPick: (territory: Jurisdiction) => void;
}>) {
  const { say } = useSay();
  return (
    <ChoiceCards
      showLabel
      label={say("library.territoryPick")}
      description={say("library.territoryAsk", { name: filename })}
      options={territories.map((territory) => ({
        id: territory,
        icon: <HomeIcon size={20} />,
        title: say(`settings.profile.territories.${territory}`),
        disabled,
      }))}
      onValueChange={(id) => onPick(id as Jurisdiction)}
      data-testid="territory-choice"
    />
  );
}

/**
 * « Quel document ? » for one file whose kind Verikora did not recognise for sure (verikora#318, § 5.4 of the design
 * direction): the kinds as `ChoiceCards`, each with its title and its hint. Picking one starts the check of that file.
 */
export function KindQuestion({
  filename,
  onPick,
  disabled = false,
  territories,
  onPickTerritory,
}: Readonly<{
  filename: string;
  onPick: (kind: DocumentKind) => void;
  disabled?: boolean;
  /** The kind is known (a lease) and these territories are offered: the question is the territory, not the kind. */
  territories?: readonly Jurisdiction[];
  onPickTerritory?: (territory: Jurisdiction) => void;
}>) {
  const { say } = useSay();
  if (territories?.length) {
    return (
      <TerritoryQuestion
        filename={filename}
        territories={territories}
        disabled={disabled}
        onPick={(territory) => onPickTerritory?.(territory)}
      />
    );
  }
  return (
    <ChoiceCards
      showLabel
      label={say("library.kindPick")}
      description={say("library.kindUnsure", { name: filename })}
      options={DOCUMENT_KINDS.map((kind) => {
        const Icon = ICONS[kind];
        return {
          id: kind,
          icon: <Icon size={20} />,
          title: say(`kinds.${kind}`),
          description: say(`library.kindHints.${kind}`),
          disabled,
        };
      })}
      onValueChange={(id) => onPick(id as DocumentKind)}
      data-testid="kind-choice"
    />
  );
}

/**
 * How many times each row's stage has changed since the row landed (krizaka-internal#8351): none for the stage it came with. Kept
 * above the list, which draws a row anew when it becomes a link, just when its check starts. Not the library's `useChangedRows`:
 * it counts a row that lands as a change.
 */
function useStageChanges(rows: readonly CheckRow[]): ReadonlyMap<string, number> {
  const [seen, setSeen] = useState<ReadonlyMap<string, { stage: CheckStage; changes: number }>>(new Map());
  const now = new Map(
    rows.map(({ id, stage }) => {
      const before = seen.get(id) ?? { stage, changes: 0 };
      return [id, before.stage === stage ? before : { stage, changes: before.changes + 1 }] as const;
    }),
  );
  if (now.size !== seen.size || [...now].some(([id, row]) => seen.get(id)?.stage !== row.stage)) {
    setSeen(now);
  }
  return new Map([...now].map(([id, row]) => [id, row.changes]));
}

/** The wash over a row whose stage has just changed, played once per change. */
function StageWash({ changes = 0 }: Readonly<{ changes?: number }>) {
  return changes ? (
    <span key={changes} aria-hidden data-kz-arrive="" className="pointer-events-none absolute inset-0" />
  ) : null;
}

/** A file already stored: open its report, or check it again. */
function DuplicateChoice({
  row,
  onRecheck,
}: Readonly<{ row: CheckRow; onRecheck: ((row: CheckRow) => void) | undefined }>) {
  const { say, locale } = useSay();
  return (
    <div className="flex flex-wrap items-center gap-4 text-sm" data-testid="duplicate-choice">
      <Link className="font-semibold text-fg-accent underline-offset-2 hover:underline" href={reportHref(locale, row)}>
        {say("check.duplicate.open")}
      </Link>
      {onRecheck ? (
        <Button size="md" variant="secondary" onClick={() => onRecheck(row)}>
          {say("check.duplicate.recheck")}
        </Button>
      ) : null}
    </div>
  );
}

/** One row per file that landed, its stage in words (verikora#326): « Quel document ? » under each uncertain one; a row under way links to its report. */
export function CheckQueue({
  rows,
  onPick,
  onRecheck,
  questions = true,
  territories,
  onPickTerritory,
}: Readonly<{
  rows: readonly CheckRow[];
  onPick: (row: CheckRow, kind: DocumentKind) => void;
  /** The territories offered, when a recognised lease asks one. */
  territories?: readonly Jurisdiction[];
  onPickTerritory?: (row: CheckRow, territory: Jurisdiction) => void;
  /** « Check it again » on a file already stored; without it a duplicate row only offers its report. */
  onRecheck?: (row: CheckRow) => void;
  /** False when the page asks « Which document? » itself, above the drop, in view (krizaka-internal#1899). */
  questions?: boolean;
}>) {
  const { say, locale } = useSay();
  const changes = useStageChanges(rows);
  if (!rows.length) return null;
  const describe = (r: CheckRow) => {
    if (r.stage === "duplicate") {
      return say("check.duplicate.message", { date: formatDate(r.storedAt, locale) });
    }
    if (r.stage === "asking" && r.askTerritory) {
      return say("check.stages.askingTerritory");
    }
    return say(`check.stages.${r.stage}`, r.refused ? { reason: say(`errors.${r.refused}`) } : undefined);
  };
  const linked = (r: CheckRow) => r.stage === "started" || r.stage === "refused";
  return (
    <div className="flex flex-col gap-4" data-testid="check-queue" data-kz-arrival="flash">
      <List
        aria-label={say("check.queueLabel")}
        items={rows}
        getId={(r) => r.id}
        chevrons
        row={(r) => ({
          title: r.filename,
          description: (
            <>
              {describe(r)}
              <StageWash changes={changes.get(r.id)} />
            </>
          ),
          ...(linked(r) ? { href: reportHref(locale, r) } : {}),
        })}
      />
      {(questions ? rows : [])
        .filter((r) => r.stage === "asking")
        .map((r) => (
          <KindQuestion
            key={r.id}
            filename={r.filename}
            onPick={(kind) => onPick(r, kind)}
            {...(r.askTerritory && { territories, onPickTerritory: (t: Jurisdiction) => onPickTerritory?.(r, t) })}
          />
        ))}
      {rows
        .filter((r) => r.stage === "duplicate")
        .map((r) => (
          <DuplicateChoice key={r.id} row={r} onRecheck={onRecheck} />
        ))}
    </div>
  );
}

/** The flow in four steps (krizaka-internal#1899): the person always sees where they are and what comes next. */
export function FlowSteps({ rows }: Readonly<{ rows: readonly CheckRow[] }>) {
  const { say } = useSay();
  const current = FLOW_STEPS.indexOf(flowStep(rows));
  const statusOf = (index: number): StepStatus => {
    if (index < current) {
      return "done";
    }
    return index === current ? "current" : "upcoming";
  };
  return (
    <Stepper
      aria-label={say("check.flow.label")}
      data-testid="check-flow"
      labels={{
        done: say("steps.state.done"),
        current: say("steps.state.current"),
        upcoming: say("steps.state.upcoming"),
        error: say("steps.state.error"),
      }}
      steps={FLOW_STEPS.map((id, index) => ({ title: say(`check.flow.${id}`), status: statusOf(index) }))}
    />
  );
}

/**
 * « Vérifier un document », the task page the header's action opens (the UX review's Y4, § 5.4 of the design direction):
 * the defaults said before the drop with « Modifier » (Errata 6), the drop zone, then one row per file in words. The kind is
 * never asked before the drop (`?type=` may still name it): a file whose kind is sure starts at once, an uncertain one is
 * asked « Quel document ? » for that file only. A single file opens its report as soon as it is under way; with several,
 * each row links to its own (verikora#318, #326).
 */
/** The question arrives under the title and the steps: on a phone it is brought on screen, never left below the fold. */
function showQuestion(el: HTMLDivElement | null) {
  el?.scrollIntoView({ block: "nearest" });
}

export function CheckView({
  jurisdictions = ["QC"],
  territory = null,
  catalogue = [],
  credits = null,
  offeredRulesets = null,
}: Readonly<{
  /** The rulesets the account's flows run: a check outside them is never launched (the report tab says why). */
  offeredRulesets?: readonly string[] | null;
  jurisdictions?: readonly Jurisdiction[];
  /** The account's territory: the law of a lease the person names. */
  territory?: string | null;
  catalogue?: readonly CatalogueItem[];
  credits?: CreditsFigure | null;
}>) {
  const { say, locale } = useSay();
  const router = useRouter();
  const [kind] = useRouteState(ROUTE_STATES.checkKind.state);
  const app = useAppConfig();
  const kindRef = useRef<DocumentKind | "auto">(kind);
  useEffect(() => {
    kindRef.current = kind;
  }, [kind]);
  const [rows, dispatch] = useReducer(checkRows, []);
  const dropped = useRef(0);
  // The type each file dropped again already holds: a person's answer, or Verikora's own reading (`namedTypeOf` tells).
  const stored = useRef(new Map<string, DocumentKind>());
  const follow = async (
    id: string,
    requested: DocumentKind | "auto",
    opens = false,
    chosen?: readonly Jurisdiction[],
  ) => {
    // A check is paid work: only a lease the person named runs under their territory's law; one recognised alone is asked first.
    const under = chosen ?? (requested === "auto" ? jurisdictions : jurisdictionsFor(jurisdictions, territory));
    const outcome = await startIfSure(id, requested, under, new Date(), undefined, offeredRulesets);
    dispatch({ type: "outcome", id, outcome, requested });
    // A refusal (an entitlement, a rule) travels to the report tab, which says it above its own form.
    // Read after the start: a file dropped meanwhile may be waiting for its answer on this page.
    if ((opens || opensAtOnce(dropped.current)) && (outcome.started || outcome.refused || requested !== "auto"))
      router.push(reportHref(locale, { id, refused: outcome.refused }));
  };
  const landed = (document: DocumentSummary, requested: DocumentKind | "auto", duplicate = false) => {
    // The same file already stored: told, then the person chooses; its old report never opens by itself (krizaka-internal#3986).
    dispatch(eventForUpload(document, duplicate));
    if (duplicate) {
      stored.current.set(document.id, document.kind);
      return;
    }
    void followLanded(document, requested);
  };
  /** A file erased since its last check comes back with the type a person named then: it is not asked twice (krizaka-internal#3981). */
  const followLanded = async (document: DocumentSummary, requested: DocumentKind | "auto") => {
    const held = requested === "auto" && document.kind !== "other";
    const named = held ? await namedTypeOf(document.id, document.kind) : document.kind;
    await follow(document.id, kindOnReupload(requested, { duplicate: held, kind: named }));
  };
  const recheck = async (row: CheckRow) => {
    const kind = stored.current.get(row.id);
    // The type is taken once: a second click finds none, and starts nothing.
    if (!kind) return;
    stored.current.delete(row.id);
    dispatch({ type: "picked", id: row.id });
    const requested = kindRef.current;
    const named = await namedTypeOf(row.id, kind);
    // The person chose this file: its report opens even among several. With no type a person named, « Quel document ? » is asked here.
    await follow(row.id, kindOnReupload(requested, { duplicate: true, kind: named }), true);
  };
  const asking = rows.filter((r) => r.stage === "asking");
  const pick = (row: CheckRow, chosen: DocumentKind, under?: readonly Jurisdiction[]) => {
    dispatch({ type: "picked", id: row.id });
    // Named by the person, the kind is sure; a mismatch with what Verikora read is still confirmed on the report tab.
    void follow(row.id, chosen, false, under);
  };
  // The person named the territory of a lease Verikora recognised: its law is theirs to choose.
  const pickTerritory = (row: CheckRow, chosen: Jurisdiction) => pick(row, "lease", [chosen]);
  return (
    <section className="flex max-w-5xl flex-col gap-5" aria-label={say("library.dropTitle")}>
      <PageHeader
        breadcrumb={
          <Link href={`/${locale}${CONSOLE_ROUTES.library}`} className="text-sm text-fg-muted hover:text-fg">
            ← {say("sections.library")}
          </Link>
        }
        title={say("shell.titles.check")}
        description={say("library.checkLead")}
      />
      <div
        className={
          catalogue.length
            ? "grid grid-cols-1 gap-8 min-[1440px]:grid-cols-[7fr_5fr] min-[1440px]:items-start"
            : "flex max-w-3xl flex-col gap-5"
        }
      >
        <div id="depot" className="flex min-w-0 scroll-mt-24 flex-col gap-5" data-testid="check-drop">
          <h2 className="m-0 font-display text-lg font-bold text-fg">{say("check.dropTitle")}</h2>
          {kind !== "auto" ? (
            <p className="m-0 text-sm text-fg-secondary" data-testid="check-chosen">
              {say("check.catalogue.chosen", { kind: say(`kinds.${kind}`) })} ·{" "}
              <Link
                className="font-semibold text-fg-accent underline-offset-2 hover:underline"
                href={checkHref(locale, "auto").replace(/#depot$/, "")}
              >
                {say("check.catalogue.change")}
              </Link>
            </p>
          ) : null}
          <DocumentUploader
            defaultsFirst
            kindRef={kindRef}
            onDrop={(files) => (dropped.current += files.length)}
            onUploaded={landed}
          />
          <div className="hidden lg:block">
            <FlowSteps rows={rows} />
          </div>
          {asking.map((r) => (
            <div key={r.id} data-testid="check-kind-question" ref={showQuestion}>
              <KindQuestion
                filename={r.filename}
                onPick={(kind) => pick(r, kind)}
                {...(r.askTerritory && { territories: jurisdictions, onPickTerritory: (t) => pickTerritory(r, t) })}
              />
            </div>
          ))}
          <CheckQueue
            rows={rows}
            onPick={pick}
            territories={jurisdictions}
            onPickTerritory={pickTerritory}
            onRecheck={(row) => void recheck(row)}
            questions={false}
          />
        </div>
        {catalogue.length ? <CheckCatalogue items={catalogue} /> : null}
      </div>
      {credits ? <CheckPlanStrip credits={credits} /> : null}
      {app?.features.batches ? (
        <p className="m-0 text-sm text-fg-secondary">
          {say("batch.fromCheck")}{" "}
          <Link
            className="font-semibold text-fg-accent underline-offset-2 hover:underline"
            href={checksTabHref(locale, "lots")}
          >
            {say("batch.fromCheckLink")}
          </Link>
        </p>
      ) : null}
      <p className="m-0 text-xs text-fg-muted">{say("library.informative")}</p>
    </section>
  );
}
