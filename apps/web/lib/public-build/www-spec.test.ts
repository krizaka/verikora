import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

import { PublicHome } from "@/components/home/PublicHome";

import { PUBLIC_ROUTES } from "../public-routes.mjs";
import { PUBLIC_OUT_DIR, PUBLIC_ROOT_LOCALE, rootPageFromHome } from "./routes.mjs";

/**
 * The App Platform spec of www.verikora.com (krizaka-internal#4624) is held to the export it serves: it builds this repository's
 * public export, serves the folder the build writes, sends `/` to a page the export holds, and never answers an app route.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

const Rule = z.object({
  match: z.object({
    authority: z.object({ exact: z.string() }).optional(),
    path: z.object({ exact: z.string().optional(), prefix: z.string().optional() }).strict().optional(),
  }),
  redirect: z
    .object({ authority: z.string().optional(), uri: z.string().optional(), redirect_code: z.number() })
    .optional(),
  component: z.object({ name: z.string() }).optional(),
});

const Spec = z.object({
  name: z.string(),
  domains: z.array(z.object({ domain: z.string(), type: z.enum(["PRIMARY", "ALIAS"]) })),
  ingress: z.object({ rules: z.array(Rule) }),
  static_sites: z.array(
    z.object({
      name: z.string(),
      github: z.object({ repo: z.string(), branch: z.string(), deploy_on_push: z.boolean() }),
      build_command: z.string(),
      output_dir: z.string(),
      index_document: z.string(),
      error_document: z.string(),
      envs: z.array(z.object({ key: z.string(), type: z.string().optional() })).optional(),
    }),
  ),
  services: z.unknown().optional(),
  jobs: z.unknown().optional(),
});

const spec = Spec.parse(parse(read("deploy/digitalocean/www.app.yaml")));
const [site] = spec.static_sites;
const rootScripts = z
  .object({ scripts: z.record(z.string(), z.string()) })
  .parse(JSON.parse(read("package.json"))).scripts;

describe("the spec of www.verikora.com (krizaka-internal#4624)", () => {
  it("is one static site and nothing else: no service, no job, no secret", () => {
    expect(spec.static_sites).toHaveLength(1);
    expect(spec.services).toBeUndefined();
    expect(spec.jobs).toBeUndefined();
    expect((site?.envs ?? []).filter((e) => e.type === "SECRET")).toEqual([]);
  });

  it("updates the coming-soon app in place, so the app's previous deployment is the rollback", () => {
    expect(spec.name).toBe("verikora-coming-soon");
    expect(read("deploy/digitalocean/www.app.yaml")).toContain("ROLLBACK: the app's previous deployment");
    expect(read(".github/workflows/deploy-spec-apply.yml")).toContain("Rollback: the previous deployment of the app");
  });

  it("builds this repository's main with the export build and its check", () => {
    expect(site?.github).toEqual({ repo: "krizaka/verikora", branch: "main", deploy_on_push: true });
    expect(site?.build_command).toBe("pnpm build:public && pnpm --filter @verikora/web check:public");
    expect(rootScripts["build:public"]).toBeDefined();
  });

  it("serves the folder the export build writes, with its 404 page for any other route", () => {
    expect(site?.output_dir).toBe(`apps/web/${PUBLIC_OUT_DIR}`);
    expect(site?.error_document).toBe("404.html");
  });

  it("names its index document: `/` is answered by the export's index.html, never by a default (krizaka-internal#6508)", () => {
    expect(site?.index_document).toBe("index.html");
  });

  it("answers on www, the apex sent to www with a 308", () => {
    expect(spec.domains).toEqual([
      { domain: "www.verikora.com", type: "PRIMARY" },
      { domain: "verikora.com", type: "ALIAS" },
    ]);
    const apex = spec.ingress.rules.find((r) => r.match.authority?.exact === "verikora.com");
    expect(apex?.redirect).toEqual({ authority: "www.verikora.com", redirect_code: 308 });
  });

  it("refuses any ingress path that is not a prefix: App Platform routes by prefix only", () => {
    for (const rule of spec.ingress.rules) {
      expect(rule.match.path?.exact, "match.path.exact").toBeUndefined();
    }
  });

  it("serves `/` as the English home itself: the bytes of en/index.html, canonical to /en/, no redirect page", () => {
    const home =
      '<!DOCTYPE html><html lang="en"><head><title>Verikora</title><link rel="canonical" href="https://www.verikora.com/en"/></head><body><h2 id="bail">Lease</h2></body></html>';
    const page = rootPageFromHome(home);
    expect(page).toBe(home.replace('href="https://www.verikora.com/en"/', 'href="https://www.verikora.com/en/"'));
    expect(page).toContain('<link rel="canonical" href="https://www.verikora.com/en/">');
    expect(page).toContain('lang="en"');
    expect(page).not.toContain("http-equiv");
    expect(rootPageFromHome(home.replace(/<link[^>]*>/, ""))).toContain(
      '<link rel="canonical" href="https://www.verikora.com/en/"></head>',
    );
    expect(PUBLIC_ROUTES).toContain(`/${PUBLIC_ROOT_LOCALE}`);
    expect(read("apps/web/scripts/build-public.mjs")).toContain("rootPageFromHome(");
  });

  it("routes every other path to the static site", () => {
    const rest = spec.ingress.rules.find((r) => r.match.path?.prefix === "/");
    expect(rest?.component?.name).toBe(site?.name);
  });

  it("holds no sign-in route: /fr/sign-in answers the 404 page", () => {
    expect(PUBLIC_ROUTES.filter((route) => route.includes("sign-in"))).toEqual([]);
  });

  it("is never applied by a merge: production moves only on the founder's approve", () => {
    const workflow = z
      .object({
        on: z.object({ push: z.object({ paths: z.array(z.string()) }), issue_comment: z.unknown() }).passthrough(),
        jobs: z.record(
          z.string(),
          z.object({
            if: z.string().optional(),
            environment: z.string().optional(),
            steps: z.array(z.unknown()).optional(),
          }),
        ),
      })
      .parse(parse(read(".github/workflows/deploy-spec-apply.yml")));
    const text = read(".github/workflows/deploy-spec-apply.yml");
    // a merge only opens the approval issue: the one job that holds the production token runs on the founder's comment alone
    const appliers = Object.entries(workflow.jobs).filter(([, job]) => job.environment === "prod");
    expect(appliers.map(([name]) => name)).toEqual(["apply-www"]);
    const condition = appliers[0]?.[1].if ?? "";
    expect(condition).toContain("github.event_name == 'issue_comment'");
    expect(condition).toContain("github.event.comment.user.id == 7701298");
    expect(condition).toContain("github.event.comment.body == 'approve'");
    expect(condition).toContain("contains(github.event.issue.labels.*.name, 'prod-approval')");
    expect(condition).toContain("github.event.issue.user.login == 'github-actions[bot]'");
    expect(workflow.on.push.paths).toContain("deploy/digitalocean/www.app.yaml");
    // `doctl apps update` appears once, in the approved job; the spec's name is checked against the live app, not an id in a file
    expect(text.match(/doctl apps update/g)).toHaveLength(1);
    expect(text.indexOf("doctl apps update")).toBeGreaterThan(text.indexOf("  apply-www:"));
  });

  it("closes the older approval issues as superseded when it opens a new one", () => {
    const text = read(".github/workflows/deploy-spec-apply.yml");
    expect(text).toContain("gh issue list --label prod-approval --state open");
    expect(text).toContain('gh issue close "$old" --comment "Superseded by #$new');
    // the new issue is never closed by its own sweep
    expect(text).toContain('"$old" != "$new"');
  });

  it("applies the last merged version of the spec, whatever the approval issue says", () => {
    const text = read(".github/workflows/deploy-spec-apply.yml");
    expect(text).toContain("git log -1 --format=%H origin/main -- deploy/digitalocean/www.app.yaml");
  });

  it("checks the live site after the apply: the home answers 200 with a title, /fr/sign-in answers 404", () => {
    const text = read(".github/workflows/deploy-spec-apply.yml");
    expect(text).toContain("https://www.verikora.com/fr/");
    expect(text).toContain("https://www.verikora.com/fr/sign-in");
    expect(text).toMatch(/<title>/);
  });

  it("checks the live root after the apply: the English home itself (English, its lease section, no meta refresh), and prints the live deployment's commit (krizaka-internal#6508)", () => {
    const text = read(".github/workflows/deploy-spec-apply.yml");
    expect(text).toContain("https://www.verikora.com/)");
    expect(text).toContain("grep -qF '<meta http-equiv=\"refresh\"' root.html");
    expect(text).toContain("grep -qF '<html lang=\"en\"' root.html");
    expect(text).toContain(
      '[ "$root" != 200 ] || [ "$rootlang" != en ] || [ "$roothome" != lease-home ] || [ "$refresh" != no-refresh ]',
    );
    expect(text).toContain('doctl apps get-deployment "$APP_ID" "$deployment"');
    expect(text).toContain("source_commit_hash");
    // an update with the same source reused an old build: the apply rebuilds main from scratch, then compares the built commit with main
    expect(text).toContain('doctl apps create-deployment "$ids" --force-rebuild --wait');
    expect(text).toContain('[ "$built" != "$main" ]');
    // no pricing check: no public page shows a price (krizaka-internal#7637)
    expect(text).not.toContain("/fr/pricing/");
    expect(text).not.toMatch(/doctl apps delete/);
  });

  it("the live home is recognised by the validated page's section", () => {
    const text = read(".github/workflows/deploy-spec-apply.yml");
    const asked = [...text.matchAll(/grep -qF '([^']+)' (root|home)\.html; then \w+=lease-home/g)];
    expect(asked.map(([, mark, file]) => [file, mark])).toEqual([
      ["root", 'id="bail"'],
      ["home", 'id="bail"'],
    ]);
    expect(text).toContain('[ "$frhome" != lease-home ]');
    expect(text).not.toContain("kz-pp-hero-text");
    for (const locale of ["en", "fr"] as const) {
      expect(renderToStaticMarkup(createElement(PublicHome, { locale }))).toContain('id="bail"');
    }
  });
});
