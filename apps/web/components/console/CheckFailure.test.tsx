import { KrizakaQueryProvider } from "@krizaka/query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n-client";
import en from "@/messages/console/en.json";
import fr from "@/messages/console/fr.json";

import { DocumentView } from "./DocumentView";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  usePathname: () => "/fr/app/documents/d1/rapport",
  useSearchParams: () => new URLSearchParams(""),
}));

const MESSAGES = { en, fr } as const;
type Locale = keyof typeof MESSAGES;

/** The whole report tab of a document whose check failed: what the card says, and that nothing below it contradicts it. */
const render = (locale: Locale, { purged = true, error = "UPSTREAM_TIMEOUT", creditRestored = false } = {}) => {
  const failed = {
    id: "a1",
    studio: "compliance-check",
    status: "failed",
    runId: "run_8f3a2c",
    blueprintVersion: "1.4.0",
    inputs: { jurisdiction: "QC" },
    report: null,
    error,
    ...(creditRestored ? { creditRestored } : {}),
    createdAt: "2026-12-26T12:00:00.000Z",
    finishedAt: "2026-12-26T12:00:04.000Z",
  };
  const initial = {
    id: "d1",
    title: "bail",
    filename: "bail.pdf",
    mimeType: "application/pdf",
    kind: "lease",
    sizeBytes: 3000,
    pages: 1,
    hasText: !purged,
    status: "failed",
    createdAt: "2026-12-26T11:59:00.000Z",
    sha256: "a".repeat(64),
    text: purged ? "" : "BAIL DE LOGEMENT",
    analyses: [failed],
    storage: {
      kind: "none",
      endpoint: null,
      region: null,
      residency: "canada",
      encrypted: true,
      owner: "krizaka",
      devOnly: false,
    },
    retainUntil: null,
    purged,
    insight: null,
  };
  const page = document(
    renderToStaticMarkup(
      <I18nProvider locale={locale} messages={{ console: MESSAGES[locale].console } as never}>
        <KrizakaQueryProvider>
          <DocumentView
            initial={initial as never}
            tab="rapport"
            place={null}
            registry={null}
            perspective="landlord"
            offer={{ studios: ["compliance-check", "document-authenticity"], jurisdictions: ["QC"], rulesets: [] }}
          />
        </KrizakaQueryProvider>
      </I18nProvider>,
    ),
  );
  return page;
};
/** The report tab's visible text, and its buttons and links by name. */
const document = (html: string) => {
  const tab = html.slice(html.indexOf('data-testid="tab-rapport"'));
  const plain = (s: string) =>
    Array.from(s.matchAll(/(?:^|>)([^<]*)/g), (m) => m[1])
      .join("")
      .replaceAll("&#x27;", "'")
      .trim();
  return {
    text: plain(tab.slice(tab.indexOf(">") + 1)),
    buttons: [...tab.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) => plain(m[1]!)),
    links: [...tab.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map((m) => ({
      href: m[1]!,
      name: plain(m[2]!),
    })),
  };
};

const WORDS = {
  fr: {
    gone: "Le document n'est pas conservé : il a été effacé, comme annoncé. Déposez-le de nouveau pour relancer la vérification.",
    drop: "Déposer le document de nouveau",
    unreadable: "un PDF dont on peut sélectionner le texte",
  },
  en: {
    gone: "The document is not kept: it was erased, as announced. Drop it again to start a new check.",
    drop: "Drop the document again",
    unreadable: "a PDF you can select text in",
  },
} as const;

describe.each(["fr", "en"] as const)(
  "a failed check whose document is not kept, %s (krizaka-internal#8476)",
  (locale) => {
    const words = WORDS[locale];
    const failure = MESSAGES[locale].console.checkFailure;

    it("offers no retry and says to drop the document again: one action, to the drop zone", () => {
      const page = render(locale);
      expect(page.text).toContain(words.gone);
      expect(page.buttons).toEqual([]);
      expect(page.links).toEqual([{ href: `/${locale}/app/check#depot`, name: words.drop }]);
      expect(page.text).not.toContain(failure.retry);
    });

    it("says the credit was given back when it was, and nothing about it otherwise", () => {
      expect(render(locale, { creditRestored: true }).text).toContain(failure.creditRestored);
      expect(render(locale).text).not.toContain(failure.creditRestored);
    });

    it("says why, so that the same unreadable copy is not dropped again", () => {
      expect(render(locale, { error: "DOCUMENT_UNREADABLE" }).text).toContain(words.unreadable);
    });

    it("a document still there keeps « try again »", () => {
      const page = render(locale, { purged: false });
      expect(page.buttons).toContain(failure.retry);
      expect(page.text).not.toContain(words.gone);
    });
  },
);
