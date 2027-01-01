// @vitest-environment jsdom
import { KrizakaQueryProvider } from "@krizaka/query";
import { DOCUMENT_KINDS, type DocumentSummary, offerOf } from "@verikora/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import CheckPage from "@/app/[locale]/(app)/app/check/page";
import { catalogueOf } from "@/lib/check-catalogue";
import { storedDocument } from "@/lib/fixtures/stored-document";
import { SEED_FLOWS } from "@/lib/flows-seed";
import { I18nProvider } from "@/lib/i18n-client";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import { CheckQueue, CheckView, FlowSteps, KindQuestion } from "./CheckView";
import { formatDate } from "./format";
import { Paywall } from "./Paywall";
import { ACCEPTED_FORMATS } from "./upload";

const pushed = vi.hoisted(() => vi.fn());
const sent = vi.hoisted(() => vi.fn());
const signedIn = vi.hoisted(() => ({ id: "eric", perspective: "landlord", territory: "QC" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushed, replace() {}, refresh() {} }),
  usePathname: () => "/fr/app/check",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
// The page as Eric gets it: a landlord of Québec, under the seeded flows; the upload is the only other thing that leaves the page through XHR.
vi.mock("@/lib/access", () => ({
  pageSession: async () => ({ account: { ...signedIn } }),
}));
vi.mock("@/lib/credits", () => ({ creditsOf: async () => ({ kind: "included" }) }));
vi.mock("@/lib/env", async (original) => ({ ...(await original<object>()), appEnvironment: () => "dev" }));
vi.mock("@/lib/flows", async (original) => {
  const flows = await original<typeof import("@/lib/flows")>();
  return { ...flows, availableFlows: async () => flows.seedFlows("dev") };
});
vi.mock("./upload", async (original) => ({ ...(await original<object>()), send: sent }));

const MESSAGES = { en: { console: en.console }, fr: { console: fr.console } } as const;
const readable = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ");
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#x27;)");
const wrap = (node: React.ReactNode, locale: "en" | "fr" = "fr") =>
  renderToStaticMarkup(
    <I18nProvider locale={locale} messages={MESSAGES[locale] as never}>
      <KrizakaQueryProvider>{node}</KrizakaQueryProvider>
    </I18nProvider>,
  );
const render = (locale: "en" | "fr" = "fr") => wrap(<CheckView />, locale);

describe("« Vérifier un document » (the UX review's Y4)", () => {
  it("has one h1 and the drop zone; the kind is not asked before a drop, Verikora recognises it from the file (verikora#318)", () => {
    const html = render();
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html.indexOf(fr.console.library.dropTitle)).toBeGreaterThan(0);
    expect(html).not.toContain('role="radiogroup"');
    expect(html).not.toContain('data-testid="kind-choice"');
    expect(readable(html)).not.toContain(fr.console.library.kindPick);
  });

  it("names the defaults before the drop, with « Modifier » (Errata 6, verikora#326), and says the check is informative", () => {
    const html = render();
    const defaults = html.indexOf('data-testid="check-defaults"');
    expect(defaults).toBeGreaterThan(0);
    // Before the drop zone (its title after the page's h1; the section's own label carries it too).
    expect(defaults).toBeLessThan(html.indexOf(fr.console.library.dropTitle, html.indexOf("</h1>")));
    const text = readable(html);
    for (const key of ["erased", "rules", "place", "modify"] as const)
      expect(text).toContain(fr.console.check.defaults[key]);
    expect(html).toContain('data-testid="keep-choice"');
    // « Ces photos sont les pages d'un document » only once photos are known (the review's C3).
    expect(html).not.toContain('data-testid="group-photos"');
    expect(readable(html)).toContain(fr.console.library.informative);
    expect(readable(render("en"))).toContain(en.console.library.informative);
  });
});

describe("the kind picker, asked only when the kind is uncertain (verikora#318, P1 of the design direction)", () => {
  for (const locale of ["fr", "en"] as const) {
    const m = MESSAGES[locale].console;
    it(`asks « ${m.library.kindPick} » for that file as a labelled radiogroup of cards, each kind's title and hint as separate text (${locale})`, () => {
      const html = wrap(<KindQuestion filename="scan-0042.pdf" onPick={() => {}} />, locale);
      const group = html.match(/<[^>]+role="radiogroup"[^>]*>/)?.[0] ?? "";
      expect(group, "a radiogroup").not.toBe("");
      const labelledBy = group.match(/aria-labelledby="([^"]+)"/)?.[1];
      expect(labelledBy, "labelled by the visible question").toBeTruthy();
      expect(html).toMatch(new RegExp(`id="${escape(labelledBy!)}"[^>]*>(?:<[^>]+>)*${escape(m.library.kindPick)}<`));
      for (const kind of DOCUMENT_KINDS) {
        // The title and the hint are two elements, never « BailLoyer, durée… » glued in one text node.
        expect(html).toMatch(new RegExp(`>${escape(m.kinds[kind])}</span>`));
        expect(html).toMatch(new RegExp(`<span id="[^"]+"[^>]*>${escape(m.library.kindHints[kind])}</span>`));
      }
      expect(readable(html)).not.toContain(m.kinds.auto);
      expect(readable(html)).toContain(m.library.kindUnsure.replace("{name}", "scan-0042.pdf"));
      expect(html).toContain('data-testid="kind-choice"');
    });
  }
});

describe("the queue: one row per file, its stage in words (verikora#326, P9)", () => {
  const row = (id: string, stage: string, refused: string | null = null) =>
    ({ id, filename: `${id}.pdf`, stage, refused }) as never;
  const queue = (rows: never[], locale: "en" | "fr" = "fr") =>
    wrap(<CheckQueue rows={rows} onPick={() => {}} />, locale);

  it("says every stage in words — progress is never a bare bar, so reduced motion keeps it", () => {
    for (const locale of ["fr", "en"] as const) {
      const m = MESSAGES[locale].console.check.stages;
      const text = readable(
        queue([row("a", "reading"), row("b", "starting"), row("c", "started"), row("d", "refused", "PAYWALL")], locale),
      );
      expect(text).toContain(m.reading);
      expect(text).toContain(m.starting);
      expect(text).toContain(m.started);
      expect(text).toContain(m.refused.replace("{reason}", MESSAGES[locale].console.errors.PAYWALL));
    }
  });

  it("asks « Quel document ? » for each uncertain file, its own labelled question, and no other", () => {
    const html = queue([row("a", "asking"), row("b", "started"), row("c", "asking")]);
    expect(html.match(/role="radiogroup"/g)).toHaveLength(2);
    expect(readable(html)).toContain(fr.console.library.kindUnsure.replace("{name}", "a.pdf"));
    expect(readable(html)).toContain(fr.console.library.kindUnsure.replace("{name}", "c.pdf"));
    expect(readable(html)).not.toContain(fr.console.library.kindUnsure.replace("{name}", "b.pdf"));
  });

  it("leaves the question to the page when asked to: the queue lists the row without its own radiogroup", () => {
    const html = wrap(<CheckQueue rows={[row("a", "asking")] as never} onPick={() => undefined} questions={false} />);
    expect(html).not.toContain('role="radiogroup"');
    expect(readable(html)).toContain("a.pdf");
  });

  it("draws the flow in four steps, the current one marked, in both languages (krizaka-internal#1899)", () => {
    for (const locale of ["fr", "en"] as const) {
      const m = MESSAGES[locale].console.check.flow;
      const html = wrap(<FlowSteps rows={[row("a", "asking")] as never} />, locale);
      const text = readable(html);
      for (const label of [m.drop, m.kind, m.running, m.result]) {
        expect(text).toContain(label);
      }
      expect(html).toContain('data-testid="check-flow"');
    }
    expect(render()).toContain('data-testid="check-flow"');
  });

  it("links a row that is under way, or refused, to its report", () => {
    const html = queue([row("a", "started"), row("b", "refused", "PAYWALL"), row("c", "reading")]);
    expect(html).toContain('href="/fr/app/documents/a/rapport"');
    expect(html).toContain('href="/fr/app/documents/b/rapport?refused=PAYWALL"');
    expect(html).not.toContain('href="/fr/app/documents/c/rapport"');
  });
});

describe("a duplicate drop (krizaka-internal#3986): « déjà dans votre bibliothèque », the choice to open or check again", () => {
  const row = {
    id: "d1",
    filename: "bail.pdf",
    stage: "duplicate",
    refused: null,
    storedAt: "2026-11-03T15:00:00.000Z",
  } as never;
  for (const locale of ["fr", "en"] as const) {
    it(`says the file is already stored, with its date, and offers both choices (${locale})`, () => {
      const m = MESSAGES[locale].console.check;
      const html = wrap(<CheckQueue rows={[row]} onPick={() => {}} onRecheck={() => {}} />, locale);
      const date = formatDate("2026-11-03T15:00:00.000Z", locale);
      expect(readable(html)).toContain(m.duplicate.message.replace("{date}", date));
      expect(html).toContain('data-testid="duplicate-choice"');
      expect(html).toContain('href="/' + locale + '/app/documents/d1/rapport"');
      expect(readable(html)).toContain(m.duplicate.open);
      expect(readable(html)).toContain(m.duplicate.recheck);
    });
  }
  it("states the exact wording of the ticket", () => {
    expect(fr.console.check.duplicate.message).toBe("Ce fichier est déjà dans votre bibliothèque (déposé le {date})");
    expect(en.console.check.duplicate.message).toBe("This file is already in your library (dropped on {date})");
  });
});

const tenant = catalogueOf(
  offerOf(SEED_FLOWS.filter((f) => f.definition.audiences.includes("tenant")).map((f) => f.definition)),
);
const withCatalogue = (props: Partial<Parameters<typeof CheckView>[0]> = {}, locale: "en" | "fr" = "fr") =>
  wrap(
    <CheckView
      catalogue={tenant}
      credits={{ kind: "pro", used: 18, cap: 100, renewsAt: null, cancelled: false }}
      {...props}
    />,
    locale,
  );

describe("« Vérifier un document », B2: the plan strip, the catalogue, the drop and the run (verikora#333)", () => {
  it("shows where the account stands: its plan and its audits from the billing state, as a muted line at the foot", () => {
    const html = withCatalogue();
    const stripStart = html.indexOf('data-testid="plan-strip"');
    const stripHtml = html.slice(stripStart, html.indexOf("</p>", stripStart) + 4);
    const text = readable(stripHtml);
    expect(text).toContain(fr.console.check.plan.names.pro);
    expect(text).toContain("18 sur 100");
    expect(stripHtml).toContain('href="/fr/app/settings/facturation"');
  });

  it("credits: the audits left shown in the strip; an account an operator made says its audits are included", () => {
    const credits = withCatalogue({ credits: { kind: "credits", left: 3 } });
    const stripStart = credits.indexOf('data-testid="plan-strip"');
    const stripHtml = credits.slice(stripStart, credits.indexOf("</p>", stripStart) + 4);
    expect(readable(stripHtml)).toMatch(/\b3\b/);
    expect(readable(withCatalogue({ credits: { kind: "included" } }))).toContain(fr.console.check.plan.names.included);
  });

  it("lists the checks that run, each with « Disponible » and one action that names its kind and leads to the drop", () => {
    const html = withCatalogue();
    const list = html.slice(html.indexOf('data-testid="check-catalogue"'));
    expect(list.match(/<li\b/g)).toHaveLength(6);
    expect(readable(list)).toContain(fr.console.check.catalogue.items["qc-residential-lease"].title);
    expect(readable(list)).not.toContain("qc-made-up");
    expect(list.match(new RegExp(escape(fr.console.check.catalogue.available), "g"))).toHaveLength(6);
    expect(list).toContain('href="/fr/app/check?type=lease#depot"');
    expect(list).toContain('href="/fr/app/check#depot"');
  });

  it("the chips carry the counts of each group, « Toutes » first", () => {
    const html = withCatalogue();
    const chips = html.slice(
      html.indexOf('data-testid="catalogue-chips"'),
      html.indexOf("</div>", html.indexOf('data-testid="catalogue-chips"')),
    );
    expect(readable(chips)).toMatch(/Toutes · 6\s+Baux · 3\s+Avis et états · 2\s+Authenticité · 1/);
  });

  it("the drop comes before the catalogue in the page (a phone reads one column: drop first), and the plan strip at the foot", () => {
    const html = withCatalogue();
    expect(html.indexOf('data-testid="check-drop"')).toBeLessThan(html.indexOf('data-testid="check-catalogue"'));
    expect(html.indexOf('data-testid="check-catalogue"')).toBeLessThan(html.indexOf('data-testid="plan-strip"'));
    expect(html).toContain('id="depot"');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
  });

  it("lets both columns shrink to a phone's width (no horizontal scroll at 360 px): one column at mobile, 7/5 at 1440 px, min-w-0 children", () => {
    const html = withCatalogue();
    expect(html).toContain("grid-cols-1");
    expect(html).toContain("min-[1440px]:grid-cols-[7fr_5fr]");
    expect(html).toMatch(/id="depot" class="[^"]*\bmin-w-0\b/);
    expect(html).toMatch(/<section class="[^"]*\bmin-w-0\b[^"]*"[^>]*aria-labelledby="catalogue-title"/);
  });

  it("without a catalogue or a billing state the page is the drop alone, as before", () => {
    const html = wrap(<CheckView />);
    expect(html).not.toContain('data-testid="check-catalogue"');
    expect(html).not.toContain('data-testid="plan-strip"');
    expect(html).toContain('data-testid="check-defaults"');
  });

  it("speaks English from the English dictionary", () => {
    const text = readable(withCatalogue({}, "en"));
    expect(text).toContain(en.console.check.catalogue.items["qc-residential-lease"].title);
    expect(text).toContain(en.console.check.plan.names.pro);
  });
});

describe("naming the document starts its check (krizaka-internal#7664)", () => {
  const ID = "d1";
  const FILE = new File(["Un papier sans titre."], "papier.txt", { type: "text/plain" });
  const CHECK_LEASE = {
    studio: "compliance-check",
    jurisdiction: "QC",
    ruleset: expect.stringMatching(/^qc-residential-lease\//),
  };
  const summary = (kind: string) =>
    ({
      id: ID,
      title: "papier",
      filename: FILE.name,
      mimeType: "text/plain",
      kind,
      sizeBytes: FILE.size,
      pages: null,
      hasText: true,
      status: "stored",
      extraction: "done",
      createdAt: "2026-11-03T15:00:00.000Z",
    }) satisfies Omit<DocumentSummary, "kind"> & { kind: string };
  const startsRefusedWith = vi.fn<() => string | null>();
  const starts: unknown[] = [];
  // What Verikora read of the file by itself: nothing it can place, unless the test says a kind and how sure it is.
  let recognised: string | null = null;
  let confidence: "high" | "medium" = "high";
  let erased = false;
  // The type the server holds on the document.
  let held = "other";
  const insight = () => ({
    understanding: {
      nature: recognised && { id: recognised, label: { fr: "", en: "" }, confidence, score: 4 },
      alternative: null,
      language: "fr",
      pages: 1,
      issuer: null,
      dates: [],
      parties: [],
      references: [],
      amounts: [],
      check: recognised && { studio: "compliance-check", documentType: recognised, ruleset: null },
      authenticity: false,
      needsModel: false,
    },
    pii: { total: 0, counts: {} },
  });
  let root: Root;
  let host: HTMLElement;

  // The BFF, as far as this page reads it. A start is accepted unless the test refuses it, or the document holds no type and the
  // request names no ruleset (a lease outside Québec): the server's own refusal (`startAnalysis`, KIND_NOT_VERIFIED).
  const bff = async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
    if (pathname !== `/api/documents/${ID}`) {
      return Response.json({ code: "NOT_FOUND" }, { status: 404 });
    }
    if (init?.method !== "POST") {
      return Response.json(
        storedDocument({
          ...summary("other"),
          insight: !erased ? insight() : undefined,
          purged: erased,
        }),
      );
    }
    const request = JSON.parse(String(init.body)) as { ruleset?: string; documentType?: string };
    starts.push(request);
    if (held === "other" && !request.ruleset && !request.documentType) {
      return Response.json({ code: "KIND_NOT_VERIFIED" }, { status: 422 });
    }
    const code = startsRefusedWith();
    return code ? Response.json({ code }, { status: 402 }) : Response.json({ analysis: {} }, { status: 202 });
  };
  const open = async (search = "") => {
    window.history.replaceState(null, "", `/fr/app/check${search}`);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const page = await CheckPage();
    await act(async () =>
      root.render(
        <I18nProvider locale="fr" messages={MESSAGES.fr as never}>
          <KrizakaQueryProvider>{page}</KrizakaQueryProvider>
        </I18nProvider>,
      ),
    );
  };
  const give = async (file: File) => {
    const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  /** `named`: a person gave the stored type; by default a file already there has one, a new file does not. */
  const drop = async (stored: { kind: string; duplicate: boolean; named?: boolean }) => {
    held = stored.kind;
    const document = { ...summary(stored.kind), kindNamed: stored.named ?? stored.duplicate };
    sent.mockResolvedValue({ document, duplicate: stored.duplicate });
    await give(FILE);
  };
  const at = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const shown = (testId: string) => vi.waitFor(() => expect(at(testId)).not.toBeNull());
  const recheck = async () => {
    await shown("duplicate-choice");
    await act(async () => at("duplicate-choice")!.querySelector("button")!.click());
  };

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Element.prototype.scrollIntoView ??= () => undefined;
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as never;
  });
  /** Names the kind; a lease Verikora recognised already asks its territory instead (krizaka-internal#8477): Québec is answered. */
  const answer = async (kind: "lease" | "invoice") => {
    await shown("check-kind-question");
    const cards = [...at("check-kind-question")!.querySelectorAll<HTMLElement>('[role="radio"]')];
    const wanted = at("territory-choice") ? fr.console.settings.profile.territories.QC : fr.console.kinds[kind];
    const card = cards.find((radio) => radio.closest("label, div")?.textContent?.includes(wanted));
    await act(async () => card!.click());
  };

  beforeEach(() => {
    starts.length = 0;
    recognised = null;
    confidence = "high";
    erased = false;
    Object.assign(signedIn, { perspective: "landlord", territory: "QC" });
    pushed.mockReset();
    startsRefusedWith.mockReset().mockReturnValue(null);
    vi.stubGlobal("fetch", bff);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("« Bail » answered by a Québec landlord sends POST /api/documents/{id} with the Québec lease, no second click", async () => {
    await open();
    await drop({ kind: "other", duplicate: false });
    await shown("check-kind-question");
    expect(starts, "nothing starts before the answer").toEqual([]);
    await answer("lease");
    await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining(CHECK_LEASE)]));
    expect(pushed).toHaveBeenCalledWith(`/fr/app/documents/${ID}/rapport`);
  });

  it("the same file dropped again, « Vérifier à nouveau » sends the start with the stored type and never asks « Quel document ? »", async () => {
    await open();
    await drop({ kind: "lease", duplicate: true });
    await recheck();
    await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining(CHECK_LEASE)]));
    expect(at("check-kind-question")).toBeNull();
    expect(pushed.mock.calls).toEqual([[`/fr/app/documents/${ID}/rapport`]]);
  });

  it("« Vérifier à nouveau » follows the type the person names on the page over the stored one", async () => {
    await open("?type=invoice");
    await drop({ kind: "lease", duplicate: true });
    await recheck();
    await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining({ ruleset: "qc-invoice" })]));
  });

  it("a refused « Vérifier à nouveau » opens the report once, with the reason to say", async () => {
    startsRefusedWith.mockReturnValue("PAYWALL");
    await open();
    await drop({ kind: "lease", duplicate: true });
    await recheck();
    await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[`/fr/app/documents/${ID}/rapport?refused=PAYWALL`]]));
  });

  // A check is paid work: the wrong starts.
  const REPORT = `/fr/app/documents/${ID}/rapport`;
  /** The page is done: the report is asked for, and what a second click could still send had the time to leave. */
  const settled = async () => {
    await vi.waitFor(() => expect(pushed).toHaveBeenCalled());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  };

  it("a lease Verikora recognised by itself starts nothing under Québec's rules until the person names it", async () => {
    recognised = "lease";
    await open();
    await drop({ kind: "lease", duplicate: false });
    await shown("territory-choice");
    expect(at("kind-choice"), "the kind is known: the territory is asked, not « Quel document ? »").toBeNull();
    expect(starts, "it may be a lease of another country").toEqual([]);
    expect(pushed).not.toHaveBeenCalled();
    await answer("lease");
    await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining(CHECK_LEASE)]));
  });

  it("a tenant of Québec who names « Bail » starts the Québec lease too", async () => {
    signedIn.perspective = "tenant";
    await open();
    await drop({ kind: "other", duplicate: false });
    await answer("lease");
    await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining(CHECK_LEASE)]));
  });

  it("a landlord in France who names « Bail » on a text read as a lease starts the French lease, never Québec's", async () => {
    signedIn.territory = "FR";
    recognised = "lease";
    confidence = "medium";
    await open();
    await drop({ kind: "lease", duplicate: false });
    await answer("lease");
    await vi.waitFor(() =>
      expect(starts).toEqual([
        { studio: "compliance-check", jurisdiction: "FR", asOf: expect.any(String), documentType: "lease" },
      ]),
    );
    await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[REPORT]]));
  });

  it.each(["FR", "BE-WAL"])(
    "a landlord of %s who names « Bail » on a text Verikora cannot place starts the lease check of their law",
    async (territory) => {
      signedIn.territory = territory;
      await open();
      await drop({ kind: "other", duplicate: false });
      await answer("lease");
      await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[REPORT]]));
      expect(starts).toEqual([expect.objectContaining({ jurisdiction: territory, documentType: "lease" })]);
    },
  );

  it("a landlord of another territory who names « Bail » sends no start: the law is not known, the report tab opens", async () => {
    signedIn.territory = "ZZ";
    await open();
    await drop({ kind: "other", duplicate: false });
    await answer("lease");
    await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[REPORT]]));
    expect(starts).toEqual([]);
  });

  it.each([
    ["a lease read as one with a doubt (a French lease)", "lease", "medium"],
    ["a lease read as one for sure, which starts nothing alone", "lease", "high"],
    ["an invoice read as one with a doubt, that the person may have corrected", "invoice", "medium"],
  ] as const)(
    "« Vérifier à nouveau » asks « Quel document ? » when the stored type is Verikora's own reading: %s",
    async (_, kind, sure) => {
      recognised = kind;
      confidence = sure;
      await open();
      await drop({ kind, duplicate: true, named: false });
      await recheck();
      await shown("check-kind-question");
      expect(starts, "nobody is known to have named it").toEqual([]);
      expect(pushed).not.toHaveBeenCalled();
      await answer("lease");
      await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining(CHECK_LEASE)]));
    },
  );

  it("« Vérifier à nouveau » starts an invoice whose reading is sure enough to start a check alone", async () => {
    recognised = "invoice";
    await open();
    await drop({ kind: "invoice", duplicate: true, named: false });
    await recheck();
    await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining({ ruleset: "qc-invoice" })]));
    expect(at("check-kind-question")).toBeNull();
  });

  it("« Vérifier à nouveau » on a file erased after its check does not ask: the server gives its result back, or says it is not kept", async () => {
    erased = true;
    startsRefusedWith.mockReturnValue("NOT_KEPT");
    await open();
    await drop({ kind: "lease", duplicate: true });
    await recheck();
    await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[`${REPORT}?refused=NOT_KEPT`]]));
    expect(at("check-kind-question")).toBeNull();
  });

  it("« Vérifier à nouveau » starts the type a person named, also when it is what Verikora read with a doubt", async () => {
    recognised = "lease";
    confidence = "medium";
    await open();
    await drop({ kind: "lease", duplicate: true });
    await recheck();
    await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining(CHECK_LEASE)]));
    expect(at("check-kind-question")).toBeNull();
  });

  it("« Vérifier à nouveau » asks for a type an older reading wrote, when today's reading no longer finds it", async () => {
    await open();
    await drop({ kind: "invoice", duplicate: true, named: false });
    await recheck();
    await shown("check-kind-question");
    expect(starts).toEqual([]);
  });

  it("a second file dropped while the first starts keeps the page: its question is not lost", async () => {
    recognised = "invoice";
    let release = () => {};
    const read = new Promise<void>((resolve) => (release = resolve));
    const second = { ...summary("other"), id: "d2", filename: "b.txt" };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const { pathname } = new URL(String(input instanceof Request ? input.url : input), "http://localhost");
      if (pathname === "/api/documents/d2") {
        return Response.json(storedDocument(second));
      }
      if (pathname === `/api/documents/${ID}` && init?.method !== "POST") {
        await read;
      }
      return bff(input, init);
    });
    await open();
    await drop({ kind: "invoice", duplicate: false });
    sent.mockResolvedValue({ document: second, duplicate: false });
    await give(new File(["b"], "b.txt", { type: "text/plain" }));
    await shown("check-kind-question");
    release();
    await vi.waitFor(() => expect(host.textContent).toContain(fr.console.check.stages.started));
    expect(starts).toHaveLength(1);
    expect(pushed, "the second file still waits for its answer").not.toHaveBeenCalled();
  });

  it.each(["other", "receipt"])(
    "« Vérifier à nouveau » on a file stored as « %s » asks « Quel document ? » in view and starts nothing before the answer",
    async (kind) => {
      await open();
      await drop({ kind, duplicate: true, named: false });
      await recheck();
      await shown("check-kind-question");
      expect(starts).toEqual([]);
      expect(pushed).not.toHaveBeenCalled();
      await answer("lease");
      await vi.waitFor(() => expect(starts).toEqual([expect.objectContaining(CHECK_LEASE)]));
    },
  );

  it("« Vérifier à nouveau » on a stored type the account is not offered starts nothing, and the report says why", async () => {
    await open();
    await drop({ kind: "contract", duplicate: true });
    await recheck();
    await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[`${REPORT}?refused=FLOW_NOT_OFFERED`]]));
    expect(starts).toEqual([]);
  });

  it("« Vérifier à nouveau » on a stored type a sure reading contradicts starts nothing: the report tab confirms", async () => {
    recognised = "invoice";
    await open();
    await drop({ kind: "lease", duplicate: true });
    await recheck();
    await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[REPORT]]));
    expect(starts).toEqual([]);
  });

  it("a double click on « Vérifier à nouveau » starts one check", async () => {
    await open();
    await drop({ kind: "lease", duplicate: true });
    await shown("duplicate-choice");
    const button = at("duplicate-choice")!.querySelector("button")!;
    await act(async () => {
      button.click();
      button.click();
    });
    await settled();
    expect(starts).toHaveLength(1);
  });

  it("a double click on « Bail » starts one check", async () => {
    await open();
    await drop({ kind: "other", duplicate: false });
    await shown("check-kind-question");
    const card = [...at("check-kind-question")!.querySelectorAll<HTMLElement>('[role="radio"]')][0]!;
    await act(async () => {
      card.click();
      card.click();
    });
    await settled();
    expect(starts).toHaveLength(1);
  });

  it("a start the server refuses after « Bail » opens the report with the reason, and is not sent again", async () => {
    startsRefusedWith.mockReturnValue("PAYWALL");
    await open();
    await drop({ kind: "other", duplicate: false });
    await answer("lease");
    await vi.waitFor(() => expect(pushed.mock.calls).toEqual([[`${REPORT}?refused=PAYWALL`]]));
    expect(starts).toHaveLength(1);
  });
});

describe("the check screens say what the product does (krizaka-internal#8477)", () => {
  const LOCALES = ["fr", "en"] as const;
  const subscription = /abonnement|subscription|\bPro\b/i;

  for (const locale of LOCALES) {
    const m = MESSAGES[locale].console;

    it(`the free dossiers used: the row and the payment panel say the same, and no subscription is offered (${locale})`, () => {
      expect(m.errors.PAYWALL).not.toMatch(subscription);
      expect(m.paywall.notice).not.toMatch(subscription);
      expect(m.paywall).not.toHaveProperty("text");
      const panel = readable(wrap(<Paywall reason="PAYWALL" />, locale));
      expect(panel).toContain(m.errors.PAYWALL);
      expect(panel).not.toMatch(subscription);
      const row = { id: "b", filename: "b.pdf", stage: "refused", refused: "PAYWALL" } as never;
      expect(readable(wrap(<CheckQueue rows={[row]} onPick={() => {}} />, locale))).toContain(
        m.check.stages.refused.replace("{reason}", m.errors.PAYWALL),
      );
    });

    it(`a recognised lease with several territories asks the territory, and never says it was not recognised (${locale})`, () => {
      const html = wrap(
        <KindQuestion filename="bail.pdf" onPick={() => {}} territories={["QC", "FR"]} onPickTerritory={() => {}} />,
        locale,
      );
      const text = readable(html);
      expect(text).toContain(m.library.territoryAsk.replace("{name}", "bail.pdf"));
      expect(text).toContain(m.settings.profile.territories.QC);
      expect(text).toContain(m.settings.profile.territories.FR);
      expect(text).not.toContain(m.library.kindUnsure.split("{name}")[0]!.trim());
      expect(html).not.toContain('data-testid="kind-choice"');
    });

    it(`a row asking the territory of a recognised lease shows that question, not « Quel document ? » (${locale})`, () => {
      const row = { id: "a", filename: "bail.pdf", stage: "asking", refused: null, askTerritory: true } as never;
      const text = readable(wrap(<CheckQueue rows={[row]} onPick={() => {}} territories={["QC", "FR"]} />, locale));
      expect(text).toContain(m.library.territoryAsk.replace("{name}", "bail.pdf"));
      expect(text).not.toContain(m.library.kindPick);
    });

    it(`a sent file's mark does not say it is kept (${locale})`, () => {
      expect(m.upload.done).toBe(locale === "fr" ? "Envoyé" : "Sent");
    });

    it(`the refusals name every format the drop zone accepts, from its one list (${locale})`, () => {
      for (const format of ACCEPTED_FORMATS) {
        expect(m.library.refusedType.toLowerCase()).toContain(format.name.toLowerCase());
        expect(m.library.hint.toLowerCase()).toContain(format.name.toLowerCase());
        expect(m.errors.UNSUPPORTED_TYPE.toLowerCase()).toContain(format.name.toLowerCase());
      }
    });

    it(`the check page says several files are possible, and its way back is the menu's entry (${locale})`, () => {
      const html = render(locale);
      expect(m.library.checkLead).not.toMatch(/one file at a time|un fichier à la fois/i);
      expect(readable(html)).toContain(m.library.checkLead);
      expect(readable(html)).toContain(`← ${m.sections.library}`);
    });
  }
});
