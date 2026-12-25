import { Button } from "@krizaka/ui/button";
import { Card } from "@krizaka/ui/card";
import { Page, Section } from "@krizaka/ui/page";
import { PageHero } from "@krizaka/ui/page-hero";

import { format, getDictionary, type Locale, type Messages } from "@/lib/i18n";
import { longDate } from "@/lib/prices/format";
import { statusLine } from "@/lib/product-status";
import { type HomeFinding, type HomeReading, homeReading, LEASE_LANGUAGE } from "@/lib/public-home";
import { contactHref } from "@/lib/site";

import { FindingPicker } from "./FindingPicker";
import { HomeDocuments } from "./HomeDocuments";
import { Given, Received } from "./ReadingPair";

type HomeWords = Messages["publicHome"];
interface PartProps {
  locale: Locale;
  words: HomeWords;
}
type ReadingProps = Readonly<PartProps & { reading: HomeReading }>;

/** The page's one action, tagged by where the visitor came from. */
function Contact({ locale, words, source }: Readonly<PartProps & { source: string }>) {
  return (
    <Button asChild variant="primary" size="lg">
      <a href={contactHref(source, locale, "business")}>{words.contact}</a>
    </Button>
  );
}

/** Where the pair comes from and its day; on a page in another language, that the lease is in French. */
function PairCaption({ locale, words, reading, text }: ReadingProps & Readonly<{ text: string }>) {
  const caption = format(text, { date: longDate(new Date(reading.recordedAt), locale) });
  return (
    <figcaption className="mt-4 text-body-sm text-fg-secondary">
      {locale === LEASE_LANGUAGE ? caption : `${caption} ${words.pair.languageNote}`}
    </figcaption>
  );
}

/** The first screen: the two sentences, for whom, the state, the one action, then a clause of a real reading and its finding. */
function Hero({ locale, words, reading, status }: ReadingProps & Readonly<{ status: string }>) {
  const { hero, lines, awaitsLawyer } = reading;
  return (
    <>
      <PageHero
        backdrop="none"
        className="max-xl:[&>.kz-frame]:grid-cols-1! max-xl:[&_.kz-hero-aside]:order-none! max-xl:[&_.kz-hero-aside]:justify-start!"
        title={
          <>
            <span className="block">{words.hero.title1}</span> <span className="block">{words.hero.title2}</span>
          </>
        }
        aside={
          <div className="flex max-w-[33rem] flex-col items-start gap-5">
            <p className="m-0 text-pretty text-body-lg text-fg-secondary">{words.hero.lead}</p>
            <p className="m-0 text-body-sm text-fg-secondary" data-testid="hero-status">
              {status}
            </p>
            <Contact locale={locale} words={words} source="verikora-home-hero" />
          </div>
        }
      />
      <Page className="pt-10 lg:pt-12">
        <figure id="proof" aria-label={words.hero.figure} className="m-0 scroll-mt-(--kz-anchor-offset)">
          <Card.Root radius="lg" className="lg:grid lg:grid-cols-[1.7fr_1fr]">
            <Given words={words.pair} lines={lines.slice(-2)} quote={hero.quote} lead />
            <Received
              words={words.pair}
              finding={hero}
              awaitsLawyer={awaitsLawyer}
              className="lg:border-l lg:border-t-0"
            />
          </Card.Root>
          <PairCaption locale={locale} words={words} reading={reading} text={words.hero.caption} />
        </figure>
      </Page>
    </>
  );
}

/** The pair of one finding: the whole excerpt above, what the reading said of it below. */
function FindingPair({ finding, ...props }: ReadingProps & Readonly<{ finding: HomeFinding }>) {
  const { words, reading } = props;
  return (
    <figure className="m-0">
      <Card.Root radius="lg">
        <Given words={words.pair} lines={reading.lines} quote={finding.quote} />
        <Received words={words.pair} finding={finding} awaitsLawyer={reading.awaitsLawyer} explain />
      </Card.Root>
      <PairCaption {...props} text={words.example.caption} />
    </figure>
  );
}

function Example(props: ReadingProps) {
  const { words, reading } = props;
  const { example } = words;
  const failed = reading.findings.length;
  const quoted = reading.findings.filter((f) => f.quote).length;
  return (
    <Section id="bail" title={example.title} lead={format(example.lead, { failed, quoted, absent: failed - quoted })}>
      <FindingPicker
        label={example.picker}
        findings={reading.findings.map((f) => ({
          id: f.id,
          title: f.title,
          detail: `${f.quote ? example.withQuote : example.withoutQuote} · ${f.reference}`,
          pair: <FindingPair {...props} finding={f} />,
        }))}
      />
    </Section>
  );
}

/** Verikora's public home while access is by invitation (krizaka-internal#8082): the validated page, from the hero to the closing. */
export function PublicHome({ locale }: Readonly<{ locale: Locale }>) {
  const { publicHome: words, landing } = getDictionary(locale);
  const reading = homeReading(locale);
  const status = statusLine(landing.status);
  return (
    <>
      <Hero locale={locale} words={words} reading={reading} status={status} />
      <Example locale={locale} words={words} reading={reading} />
      <HomeDocuments words={words.documents}>
        {/* The one limit the home states, whatever the ruleset's review; `#limites` is where old links still point. */}
        <p
          id="limites"
          className="m-0 mt-8 scroll-mt-(--kz-anchor-offset) text-pretty border-t border-border-default pt-5 text-body-md text-fg-secondary"
        >
          {words.legalAdvice}
        </p>
      </HomeDocuments>
      <Section id="contact" title={words.closing.title}>
        <div className="flex flex-col items-start gap-5">
          <Contact locale={locale} words={words} source="verikora-home-closing" />
          <p className="m-0 text-body-sm text-fg-secondary">{status}</p>
        </div>
      </Section>
    </>
  );
}
