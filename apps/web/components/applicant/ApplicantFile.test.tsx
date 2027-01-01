// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDate } from "@/components/console/format";
import { LINK } from "@/lib/applicant-file-rules";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";

import { ApplicantFile } from "./ApplicantFile";

vi.mock("./upload", () => ({ sendApplicantDocument: async () => undefined }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = (over: Record<string, unknown> = {}) => ({
  status: LINK.open,
  expiresAt: "2026-11-07T15:00:00.000Z",
  types: [
    { id: "pay-stub", fields: [], retentionPolicy: "after-check" },
    { id: "bank-statement", fields: [], retentionPolicy: "after-check" },
  ],
  documents: [] as { id: string; typeId: string; filename: string; sizeBytes: number; signals?: unknown[] }[],
  ...over,
});
type Purpose = "DOCUMENT_CHECK" | "DOCUMENT_KEEP";
const pageOf = (file = state(), consents: Purpose[] = [], locale: "en" | "fr" = "en") => {
  const t = locale === "en" ? en : fr;
  return (
    <ApplicantFile
      token={"t".repeat(30)}
      initial={{ ...file, documents: file.documents.map((d) => ({ signals: [], ...d })) } as never}
      consents={{ active: consents, withdrawals: 0 }}
      noticeVersion="2026-10-30.1"
      words={{
        applicant: t.applicant,
        file: t.applicantFile,
        traces: t.console.analysis.traces,
        levels: t.console.analysis.levels,
        unknown: t.console.errors.UNKNOWN,
      }}
      locale={locale}
      expires="November 7, 2026"
    />
  );
};
const render = (...page: Parameters<typeof pageOf>) => renderToStaticMarkup(pageOf(...page));
const SUBMIT_OFF = /disabled=""[^>]*data-testid="submit-file"|data-testid="submit-file"[^>]*disabled=""/;
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ");

describe("the applicant's page, as drawn (verikora#341)", () => {
  it("shows exactly the documents the request asked for, with what each is for", () => {
    const html = render();
    expect(html).toContain('data-testid="asked-pay-stub"');
    expect(html).toContain('data-testid="asked-bank-statement"');
    expect(html).not.toContain('data-testid="asked-identity-document"');
    expect(text(html)).toContain(en.applicantFile.types["pay-stub"].what);
  });

  it("keeps the drop closed and says why until the applicant consents to the check", () => {
    const html = render();
    expect(html).toContain('data-testid="consent-first"');
    expect(html).toMatch(/<input[^>]*type="file"[^>]*disabled/);
    expect(html).toContain("disabled");
    const consented = render(state(), ["DOCUMENT_CHECK"]);
    expect(consented).not.toContain('data-testid="consent-first"');
    expect(consented).not.toMatch(/<input[^>]*type="file"[^>]*disabled/);
  });

  it("leaves « Send my file » off until a document is received", () => {
    expect(render(state(), ["DOCUMENT_CHECK"])).toMatch(SUBMIT_OFF);
    const sent = state({ documents: [{ id: "d1", typeId: "pay-stub", filename: "talon.pdf", sizeBytes: 2048 }] });
    const html = render(sent, ["DOCUMENT_CHECK"]);
    expect(html).not.toMatch(SUBMIT_OFF);
    expect(text(html)).toContain("talon.pdf");
  });

  it.each([
    [LINK.revoked, "This link was revoked."],
    [LINK.expired, "This link expired."],
    [LINK.closed, "This file was closed."],
  ] as const)("a %s link says so and offers neither the submission nor a new consent", (status, words) => {
    const html = render(state({ status }), ["DOCUMENT_CHECK"]);
    expect(text(html)).toContain(words);
    expect(html).not.toContain('data-testid="submit-file"');
    expect(html).toMatch(/id="consent-DOCUMENT_KEEP"[^>]*disabled|disabled[^>]*id="consent-DOCUMENT_KEEP"/);
  });

  it("a sent file says it was sent, and still offers the erasure", () => {
    const html = render(state({ status: LINK.used }), ["DOCUMENT_CHECK"]);
    expect(text(html)).toContain(en.applicantFile.submitted);
    expect(html).toContain('data-testid="applicant-erase"');
  });

  it("never shows a placeholder or a retention the file flow does not have", () => {
    expect(text(render())).not.toMatch(/\{[a-z]+\}/);
    expect(text(render(state(), [], "fr"))).not.toMatch(/\{[a-z]+\}/);
  });

  it("speaks French from the French dictionary, with no raw key", () => {
    const html = render(state(), [], "fr");
    expect(text(html)).toContain("Vos documents");
    expect(text(html)).toContain(fr.applicantFile.page.consentFirst);
    expect(text(html)).not.toMatch(/applicantFile\.|applicant\./);
  });

  it("uses no mono face and no error colour outside a refusal", () => {
    const html = render();
    expect(html).not.toContain("font-mono");
    expect(html).not.toMatch(/text-(danger|red)/);
  });

  describe("the traces found in the person's own documents (ADR-0014, verikora#626)", () => {
    const TRACES = [
      {
        id: "PDF-REV-002",
        level: "incohérent",
        observation: "A later save replaced the object that draws the net amount.",
        family: "history",
        evidence: { page: 2, revision: 2 },
        answer: { text: "Signed after I downloaded it.", at: "2026-10-30T15:00:00.000Z" },
      },
      {
        id: "PDF-FONT-001",
        level: "inhabituel",
        observation: "One font appears on one page only.",
        family: "layout",
        evidence: { page: 1 },
        answer: null,
      },
    ];
    const withTraces = (status: string = LINK.open) =>
      state({
        status,
        documents: [{ id: "d1", typeId: "pay-stub", filename: "stub.pdf", sizeBytes: 1000, signals: TRACES }],
      });

    it("lists each trace in the owner's words, with the ordinary explanations and a box holding the answer already given", () => {
      const html = render(withTraces(), ["DOCUMENT_CHECK"]);
      expect(html).toContain('data-testid="trace-PDF-REV-002"');
      expect(html).toContain('data-testid="trace-PDF-FONT-001"');
      const t = text(html);
      expect(t).toContain(en.applicantFile.answer.title);
      expect(t).toContain("A later save replaced the object that draws the net amount.");
      expect(t).toContain(en.console.analysis.traces.ordinary.history);
      expect(t).toContain(en.console.analysis.traces.page.replace("{page}", "2"));
      expect(html).toContain("Signed after I downloaded it.");
      expect(t).toContain(
        en.applicantFile.answer.saved.replace("{date}", formatDate("2026-10-30T15:00:00.000Z", "en")),
      );
    });

    it("says nothing at all when no trace was found, and never a score or a verdict", () => {
      expect(render(state(), ["DOCUMENT_CHECK"])).not.toContain("applicant-traces");
      expect(text(render(withTraces(), ["DOCUMENT_CHECK"]))).not.toMatch(/forged|fake|fraud|score|%/i);
    });

    it("closes the boxes once the link is revoked, and in French reads the same section", () => {
      expect(render(withTraces(LINK.revoked), ["DOCUMENT_CHECK"])).toMatch(/<textarea[^>]*disabled/);
      expect(text(render(withTraces(), ["DOCUMENT_CHECK"], "fr"))).toContain(fr.applicantFile.answer.title);
    });
  });
});

/**
 * The applicant's route as the page meets it (app/api/applicant/route.ts): one request is recorded when it is answered, and the
 * test chooses when. A lost answer is a request the server recorded and the page never heard about.
 */
function applicantRoute(given: Purpose[], file = state()) {
  const active = new Set<string>(given);
  let withdrawals = 0;
  const based: number[] = [];
  const waiting: { body: { action: string; purpose?: Purpose }; settle: (lost: boolean) => void }[] = [];
  const sent: string[] = [];
  let status: string = file.status;
  let erased = false;
  const ERASED = Response.json({ code: "APPLICATION_ERASED", error: "This application was erased" }, { status: 410 });
  const answerTo = ({ action, purpose }: { action: string; purpose?: Purpose }) => {
    if (action === "grant") {
      active.add(purpose!);
    }
    if (action === "withdraw") {
      withdrawals += 1;
      active.delete(purpose!);
    }
    if (action === "erase") {
      active.clear();
      erased = true;
      return { erased: true };
    }
    if (action === "submit") {
      status = LINK.used;
      return { submitted: true };
    }
    return {
      purposes: ["DOCUMENT_CHECK", "DOCUMENT_KEEP"].map((p) => ({ purpose: p, granted: active.has(p) })),
      withdrawals,
      file: { ...file, status, documents: file.documents.map((d) => ({ signals: [], ...d })) },
    };
  };
  vi.stubGlobal(
    "fetch",
    (_url: string, init: { body: string }) =>
      new Promise<Response>((resolve, reject) => {
        const body = JSON.parse(init.body);
        sent.push(body.action);
        if (body.action === "grant") {
          based.push(body.withdrawals);
        }
        const settle = (lost: boolean) => {
          if (erased) {
            return resolve(ERASED);
          }
          const answer = answerTo(body);
          return lost ? reject(new TypeError("connection lost")) : resolve(Response.json(answer));
        };
        waiting.push({ body, settle });
      }),
  );
  const answerNext = (lost: boolean) =>
    act(async () => {
      waiting.shift()!.settle(lost);
      await new Promise((done) => setTimeout(done, 0));
    });
  return { sent, active, based, answer: () => answerNext(false), loseTheAnswer: () => answerNext(true) };
}

describe("what the person last chose is what is recorded (krizaka-internal#8145)", () => {
  let root: Root;
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const RECEIVED = state({ documents: [{ id: "d1", typeId: "pay-stub", filename: "talon.pdf", sizeBytes: 2048 }] });
  const open = async (given: Purpose[], file = state()) => {
    const route = applicantRoute(given, file);
    await act(async () => root.render(pageOf(file, given)));
    return route;
  };
  const box = (purpose: Purpose) => host.querySelector<HTMLButtonElement>(`#consent-${purpose}`)!;
  const isOn = (purpose: Purpose) => box(purpose).getAttribute("aria-checked") === "true";
  /** The box waits for an answer: it takes no choice, and keeps the focus (a disabled one loses it). */
  const waits = (purpose: Purpose) => {
    expect(box(purpose).disabled).toBe(false);
    return box(purpose).getAttribute("aria-disabled") === "true";
  };
  const click = (element: HTMLElement) => act(async () => element.click());
  const submit = () => host.querySelector<HTMLButtonElement>('[data-testid="submit-file"]')!;

  it("a second click during the recording never grants again", async () => {
    const route = await open(["DOCUMENT_CHECK"]);
    await click(box("DOCUMENT_KEEP"));
    await click(box("DOCUMENT_KEEP"));
    expect(route.sent).toEqual(["grant"]);
    await route.answer();
    await click(box("DOCUMENT_KEEP"));
    expect(route.sent.filter((action) => action === "grant")).toHaveLength(1);
  });

  it("a quick withdrawal is recorded as a withdrawal", async () => {
    const route = await open(["DOCUMENT_CHECK"]);
    await click(box("DOCUMENT_KEEP"));
    await route.answer();
    expect(waits("DOCUMENT_KEEP"), "the choice is recorded, the box takes the next one").toBe(false);
    await click(box("DOCUMENT_KEEP"));
    await route.answer();
    expect(route.sent).toEqual(["grant", "withdraw"]);
    expect([...route.active]).toEqual(["DOCUMENT_CHECK"]);
    expect(isOn("DOCUMENT_KEEP")).toBe(false);
  });

  it("a consent says which state it is based on, so the server refuses one that arrives late (krizaka-internal#8153)", async () => {
    const route = await open([]);
    for (let n = 0; n < 3; n += 1) {
      await click(box("DOCUMENT_KEEP"));
      await route.answer();
    }
    expect(route.sent).toEqual(["grant", "withdraw", "grant"]);
    expect(route.based).toEqual([0, 1]);
  });

  it("the page stays busy until the new state is shown", async () => {
    const route = await open(["DOCUMENT_CHECK"], RECEIVED);
    await click(submit());
    await route.answer();
    expect(route.sent).toEqual(["submit", "view"]);
    expect(submit().disabled).toBe(true);
    expect(waits("DOCUMENT_CHECK")).toBe(true);
    await route.answer();
    expect(host.textContent).toContain(en.applicantFile.submitted);
    expect(waits("DOCUMENT_CHECK"), "a consent can still be withdrawn").toBe(false);
  });

  it.each([
    ["en", en],
    ["fr", fr],
  ] as const)("says to a screen reader that the choice is being recorded (%s)", async (locale, words) => {
    const route = applicantRoute([]);
    await act(async () => root.render(pageOf(state(), [], locale)));
    const said = host.querySelector('[data-testid="consent-recording"]')!;
    expect(said.textContent).toBe("");
    await click(box("DOCUMENT_CHECK"));
    expect(box("DOCUMENT_CHECK").getAttribute("aria-busy")).toBe("true");
    expect(said.textContent).toBe(words.applicantFile.page.sending);
    await route.answer();
    expect(box("DOCUMENT_CHECK").getAttribute("aria-busy")).toBe("false");
    expect(said.textContent).toBe("");
  });

  it("a choice whose answer is lost is read again, so the box never hides a consent that stands", async () => {
    const route = await open(["DOCUMENT_CHECK"]);
    await click(box("DOCUMENT_KEEP"));
    await route.loseTheAnswer();
    expect(waits("DOCUMENT_KEEP")).toBe(true);
    await route.answer();
    expect(isOn("DOCUMENT_KEEP")).toBe(true);
    expect(host.querySelector('[role="alert"]'), "the failure stays said").not.toBeNull();
    await click(box("DOCUMENT_KEEP"));
    await route.answer();
    expect(route.sent).toEqual(["grant", "view", "withdraw"]);
    expect(route.active.has("DOCUMENT_KEEP")).toBe(false);
  });

  it("a document received during the recording waits its turn, so an older state never replaces the choice", async () => {
    const route = await open(["DOCUMENT_CHECK"]);
    await click(box("DOCUMENT_KEEP"));
    const input = host.querySelector<HTMLInputElement>('[data-testid="asked-pay-stub"] input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["%PDF-"], "talon.pdf", { type: "application/pdf" })] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(route.sent).toEqual(["grant"]);
    await route.answer();
    expect(route.sent).toEqual(["grant", "view"]);
    expect(waits("DOCUMENT_KEEP")).toBe(true);
    await route.answer();
    expect(isOn("DOCUMENT_KEEP")).toBe(true);
    expect(waits("DOCUMENT_KEEP")).toBe(false);
  });

  it("an erasure keeps the page busy, then says the file is gone", async () => {
    const route = await open(["DOCUMENT_CHECK"], RECEIVED);
    const erase = () => host.querySelector<HTMLButtonElement>('[data-testid="applicant-erase"] button')!;
    await click(erase());
    await click(erase());
    expect(route.sent).toEqual(["erase"]);
    expect(waits("DOCUMENT_CHECK")).toBe(true);
    await route.answer();
    expect(host.textContent).toContain(en.applicant.erased);
  });

  /** What a browser does with the space bar: the button that has the focus is clicked, unless it is disabled. */
  const pressSpace = () =>
    act(async () => {
      const focused = document.activeElement as HTMLButtonElement;
      if (!focused.disabled) {
        focused.click();
      }
    });

  it("the focus stays on the consent box while it records", async () => {
    const route = await open([]);
    box("DOCUMENT_CHECK").focus();
    await pressSpace();
    expect(waits("DOCUMENT_CHECK")).toBe(true);
    expect(document.activeElement).toBe(box("DOCUMENT_CHECK"));
    await pressSpace();
    expect(route.sent, "a box that waits takes no choice").toEqual(["grant"]);
    await route.answer();
    expect(waits("DOCUMENT_CHECK")).toBe(false);
    expect(document.activeElement).toBe(box("DOCUMENT_CHECK"));
  });

  it("the keyboard gives and withdraws a consent", async () => {
    const route = await open([]);
    box("DOCUMENT_CHECK").focus();
    await pressSpace();
    await route.answer();
    await pressSpace();
    await route.answer();
    expect(route.sent).toEqual(["grant", "withdraw"]);
    expect(isOn("DOCUMENT_CHECK")).toBe(false);
  });

  it("an erasure whose answer was lost is shown as erased", async () => {
    const route = await open(["DOCUMENT_CHECK"], RECEIVED);
    const erase = () => host.querySelector<HTMLButtonElement>('[data-testid="applicant-erase"] button')!;
    await click(erase());
    await click(erase());
    await route.loseTheAnswer();
    await route.answer();
    expect(route.sent).toEqual(["erase", "view"]);
    expect(host.textContent).toContain(en.applicant.erased);
    expect(host.querySelector('[data-testid="applicant-erase"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("h1"));
  });
});
