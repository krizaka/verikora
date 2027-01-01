import { Button } from "@krizaka/ui/button";
import { Grid } from "@krizaka/ui/columns";
import { CtaPanel } from "@krizaka/ui/cta-panel";
import { Page, Section } from "@krizaka/ui/page";

import { format, getDictionary, type Locale, type Messages, translator } from "@/lib/i18n";
import { longDate } from "@/lib/prices/format";
import { statusLine } from "@/lib/product-status";
import { type HomeExample, homeReading } from "@/lib/public-home";
import { contactHref } from "@/lib/site";

import { HomeLimits } from "./HomeLimits";
import { HomeOpening, type OpeningExample } from "./HomeOpening";

type HomeWords = Messages["publicHome"];

/** The page's one action, tagged by where the visitor came from. */
function Contact({ locale, words, source }: Readonly<{ locale: Locale; words: HomeWords; source: string }>) {
  return (
    <Button asChild variant="primary" size="lg">
      <a href={contactHref(source, locale, "business")}>{words.contact}</a>
    </Button>
  );
}

/** One recorded run, dressed as a tab of the library's block. */
function openingExample(example: HomeExample, words: HomeWords, locale: Locale): OpeningExample {
  const t = translator(locale);
  const { count, findings, respected, rest } = example;
  const own = words.examples[example.id];
  const [language] = example.language.split("-");
  return {
    id: example.id,
    tab: own.tab,
    word: own.word,
    detail: own.detail,
    caption: <span>{format(own.caption, { date: longDate(new Date(example.recordedAt), locale) })}</span>,
    excerpt: {
      title: example.title,
      lines: example.lines,
      quotes: findings.flatMap((finding) => finding.quote ?? []),
      ...(example.unsigned ? { unsigned: words.example.unsigned } : {}),
    },
    ...(language === locale ? {} : { givenLang: language }),
    verdict: respected ? t("publicHome.example.met", { count }) : t("publicHome.example.toReview", { count }),
    count: format(words.example.count, { total: example.total }),
    findings: findings.map(({ verdict, title, reference, text }) => ({
      verdict,
      title,
      reference,
      text,
      tone: respected ? "success" : "danger",
    })),
    ...(respected || rest === 0 ? {} : { more: t("publicHome.example.more", { count: rest }) }),
  };
}

/** Verikora's public home while access is by invitation (krizaka-internal#8652): the title, one example in three tabs, the limits, the documents, the contact. `closed`: the status says so instead of « by invitation ». */
export function PublicHome({ locale, closed = false }: Readonly<{ locale: Locale; closed?: boolean }>) {
  const { publicHome: words, landing, closed: closedWords } = getDictionary(locale);
  const { hero, example, documents } = words;
  const reading = homeReading(locale);
  const [first, ...others] = reading.examples.map((e) => openingExample(e, words, locale));
  return (
    <>
      {first ? (
        <HomeOpening
          data-demo
          title={hero.title}
          label={example.label}
          labels={{ given: example.given, received: example.received, respected: example.respected }}
          examples={[first, ...others]}
          lead={hero.lead}
        >
          <Contact locale={locale} words={words} source="verikora-home-hero" />
          <p className="m-0 max-w-prose text-body-sm text-fg-secondary" data-testid="hero-status">
            {closed ? `${closedWords.title}.` : statusLine(landing.status)} {hero.audience}
          </p>
        </HomeOpening>
      ) : null}
      <HomeLimits words={words.limits} legalAdvice={words.legalAdvice} reading={reading} />
      <Section id="documents" title={documents.title}>
        <Grid columns={{ compact: 1, regular: 1, expanded: 2 }} gap="xl">
          {[documents.report, documents.access].map(({ title, text }) => (
            <div key={title}>
              <h3 className="m-0 font-display text-title-md font-semibold text-fg-title">{title}</h3>
              <p className="m-0 mt-2 text-pretty text-body-md text-fg-secondary">{text}</p>
            </div>
          ))}
        </Grid>
      </Section>
      <Page className="py-14 lg:py-20">
        <CtaPanel id="contact" title={words.closing.title}>
          <Contact locale={locale} words={words} source="verikora-home-closing" />
        </CtaPanel>
      </Page>
    </>
  );
}
