#!/usr/bin/env node
// The home's first screen (krizaka-internal#8082, after the UX review's F6 and F8): the hero starts under the floating bar, never hidden by it
// and never after a void; on a phone (390 x 844) the h1, the state, the one action and the quoted clause are all inside the first screen; and no
// two blocks of the top chrome (the notice, the floating bar) overlap at 390, 1280 and 1600 px (verikora#449). Both languages, both themes, in a
// real browser.
//
//   node scripts/check-home-first-screen.mjs --base http://localhost:3000
//
// Exits 1 listing every page × viewport × theme with a problem.
import { chromium } from "playwright-core";

import { auditPage, auditContext, loadSettled } from "@krizaka/page-audit";

// The most the home leaves between the bar's bottom and the top of its hero: 84 px on a phone, 104 px above 720 px (`--kz-hero-top` in
// globals.css); more is a void.
export const GAP_MAX_PX = 112;
export const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1600, height: 900 },
];
export const PAGES = ["/fr", "/en"];
export const THEMES = ["dark", "light"];

/**
 * Runs in the page: the bar's bottom (the bar stands below the notice of a non-production deployment), the top of the hero (the higher of its
 * title and its aside: side by side, the title sits at the bottom of the row), and the bottom of each thing a phone's first screen holds.
 */
export const MEASURE = `(() => {
  const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
  const bottom = (sel) => rect(sel)?.bottom ?? null;
  const bar = rect("[data-site-bar] > *") ?? rect("nav");
  const tops = [rect("main .kz-hero-text"), rect("main .kz-hero-aside")].filter(Boolean).map((r) => r.top);
  return {
    barBottom: bar ? bar.bottom : null,
    contentTop: tops.length ? Math.min(...tops) : null,
    h1Bottom: bottom("main h1"),
    stateBottom: bottom('main [data-testid="hero-status"]'),
    actionBottom: bottom('main .kz-hero a[href*="/contact?"]'),
    clauseBottom: bottom("main #proof mark"),
  };
})()`;

/** A pixel position in words: rounded, or « none » when the element was not found. */
const px = (value) => (value == null ? "none" : Math.round(value));

/** What a phone's first screen holds, by the measure that says where it ends. */
const FIRST_SCREEN = [
  ["the h1", "h1Bottom"],
  ["the state", "stateBottom"],
  ["the action", "actionBottom"],
  ["the quoted clause", "clauseBottom"],
];

/** The phone's first screen: each thing it lacks, named. */
function phoneProblems(m, where) {
  if (m.width >= 600) {
    return [];
  }
  return FIRST_SCREEN.filter(([, key]) => m[key] == null || m[key] > m.height).map(
    ([name, key]) => `${where}: ${name} is not within the first ${m.height} px (bottom ${px(m[key])})`,
  );
}

/** The problems of one measure, in words. */
export function problemsOf(m) {
  const where = `${m.path} @${m.width} ${m.theme}`;
  if (m.barBottom === null || m.contentTop === null) {
    return [`${where}: no bar or no hero`];
  }
  const out = [];
  // The bar clears the top chrome (the notice of a non-production deployment): the gap is counted from the bar's bottom, and an overlap
  // of the two is its own problem below (verikora#449).
  const gap = m.contentTop - m.barBottom;
  if (gap < 0) {
    out.push(`${where}: the hero starts ${Math.round(-gap)} px above the bar's bottom, under it`);
  } else if (gap > GAP_MAX_PX) {
    out.push(`${where}: a void of ${Math.round(gap)} px under the bar, before the hero`);
  }
  out.push(...phoneProblems(m, where));
  if ((m.chromeOverlaps ?? []).length) {
    out.push(`${where}: the top chrome chromeOverlaps (${m.chromeOverlaps.slice(0, 2).join(", ")})`);
  }
  return out;
}

export async function check({ base }) {
  const browser = await chromium.launch();
  const problems = [];
  try {
    for (const theme of THEMES) {
      for (const viewport of VIEWPORTS) {
        const ctx = await auditContext(browser, { viewport, colorScheme: theme });
        await ctx.addInitScript((t) => {
          try {
            localStorage.setItem("kz-theme", t);
          } catch {
            /* nothing kept */
          }
        }, theme);
        const page = await ctx.newPage();
        for (const path of PAGES) {
          await loadSettled(page, `${base}${path}`, { waitUntil: "networkidle", timeout: 90000 });
          const m = await page.evaluate(MEASURE);
          if (viewport.width < 600)
            console.log(
              `home first screen: ${path} @${viewport.width} ${theme}: the quoted clause ends at ${px(m.clauseBottom)} of ${viewport.height}`,
            );
          const { chromeOverlaps } = await page.evaluate(auditPage);
          problems.push(...problemsOf({ ...m, chromeOverlaps, path, theme, ...viewport }));
        }
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
  return problems;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const i = process.argv.indexOf("--base");
  const base = i >= 0 ? process.argv[i + 1] : "http://localhost:3000";
  const problems = await check({ base });
  for (const p of problems) console.error(`check-home-first-screen: ${p}`);
  if (problems.length) process.exit(1);
  console.log(
    `home first screen: the hero under the bar; the h1, the state, the action and the quoted clause on a phone's first screen — ${PAGES.length} pages x ${VIEWPORTS.length} viewports x ${THEMES.length} themes`,
  );
}
