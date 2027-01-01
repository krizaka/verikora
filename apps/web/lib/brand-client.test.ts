import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * A client file that reaches `@krizaka/org`, itself or through another file, sends the company's whole record to the browser: retired code
 * names, repository addresses, demo personas (krizaka-internal#8162). The name a screen draws comes from the server, as a prop.
 */
const ROOT = resolve(import.meta.dirname, "..");
const RECORD = "@krizaka/org";
const SOURCES = ["app", "components", "lib"];
const EXTENSIONS = ["", ".ts", ".tsx", ".mjs", "/index.ts", "/index.tsx"];

const filesOf = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return filesOf(path);
    }
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

const isTypeOnly = (node: ts.ImportDeclaration | ts.ExportDeclaration): boolean => {
  if (ts.isExportDeclaration(node)) {
    return node.isTypeOnly;
  }
  const clause = node.importClause;
  if (!clause) {
    return false;
  }
  const names = clause.namedBindings;
  const onlyTypes = !!names && ts.isNamedImports(names) && names.elements.every((e) => e.isTypeOnly);
  return clause.isTypeOnly || (!clause.name && onlyTypes);
};

interface Module {
  /** `"use client"`, `"use server"`: the strings that open the file. */
  directives: string[];
  /** What it imports at run time: its static imports and re-exports, and its `import("…")`. */
  imports: string[];
}
const known = new Map<string, Module>();
const moduleOf = (path: string): Module => {
  const before = known.get(path);
  if (before) {
    return before;
  }
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const directives: string[] = [];
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) {
      break;
    }
    directives.push(statement.expression.text);
  }
  const imports: string[] = [];
  const visit = (node: ts.Node): void => {
    const declared = ts.isImportDeclaration(node) || ts.isExportDeclaration(node);
    if (declared && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && !isTypeOnly(node)) {
      imports.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [target] = node.arguments;
      if (target && ts.isStringLiteralLike(target)) {
        imports.push(target.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const read = { directives, imports };
  known.set(path, read);
  return read;
};

type Target = string | null | { [condition: string]: Target };
/** The conditions a browser build answers to. */
const CONDITIONS = new Set(["browser", "import", "default"]);
const chosen = (target: Target | undefined): string | null => {
  if (typeof target === "string" || !target) {
    return target ?? null;
  }
  const match = Object.keys(target).find((condition) => CONDITIONS.has(condition) && chosen(target[condition]));
  return match ? chosen(target[match]) : null;
};

const FAMILY = /^(@(?:krizaka|verikora)\/[\w-]+)(\/.+)?$/;
/** The package's folder, looked for from the file that imports it, as Node does. */
const packageFolder = (from: string, name: string): string | null => {
  for (let dir = dirname(realpathSync(from)); dir !== dirname(dir); dir = dirname(dir)) {
    const folder = join(dir, "node_modules", name);
    if (existsSync(folder)) {
      return realpathSync(folder);
    }
  }
  return null;
};
/** The file of one of our packages a specifier names, by the package's own `exports`: a package may bring the record too. */
const packageFile = (from: string, specifier: string): string => {
  const [, name, entry = ""] = FAMILY.exec(specifier)!;
  const folder = packageFolder(from, name!);
  const { exports } = folder
    ? (JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { exports?: Record<string, Target> })
    : {};
  const wildcard = Object.keys(exports ?? {}).find(
    (key) => key.endsWith("*") && `.${entry}`.startsWith(key.slice(0, -1)),
  );
  const target = chosen(exports?.[`.${entry}`]) ?? (wildcard ? chosen(exports?.[wildcard]) : null);
  if (!folder || !target) {
    // A way the walk cannot follow could lead to the record: never passed over in silence.
    throw new Error(`${relative(ROOT, from)} imports ${specifier}, which cannot be resolved`);
  }
  return join(folder, wildcard ? target.replaceAll("*", () => `.${entry}`.slice(wildcard.length - 1)) : target);
};

const fileOf = (from: string, specifier: string): string | null => {
  if (FAMILY.test(specifier)) {
    return packageFile(from, specifier);
  }
  const base = specifier.startsWith("@/")
    ? join(ROOT, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null;
  if (!base) {
    return null;
  }
  const bases = [base, base.replace(/\.js$/, "")];
  const file = bases.flatMap((b) => EXTENSIONS.map((e) => b + e)).find((p) => existsSync(p) && statSync(p).isFile());
  if (!file) {
    throw new Error(`${relative(ROOT, from)} imports ${specifier}, which cannot be resolved`);
  }
  return file;
};

const isClient = (path: string) => moduleOf(path).directives.includes("use client");
/** A server action's file never travels: the browser receives a reference. */
const staysOnServer = (path: string) => moduleOf(path).directives.includes("use server");

/** The chain from a client file to the record, or null. */
function wayToRecord(start: string): string[] | null {
  const queue = [[start]];
  const seen = new Set([start]);
  for (let chain = queue.shift(); chain; chain = queue.shift()) {
    const file = chain.at(-1)!;
    for (const specifier of moduleOf(file).imports) {
      if (specifier === RECORD || specifier.startsWith(`${RECORD}/`)) {
        return [...chain, specifier];
      }
      const next = fileOf(file, specifier);
      if (!next || seen.has(next) || !/\.(?:tsx?|m?js)$/.test(next) || staysOnServer(next)) {
        continue;
      }
      seen.add(next);
      queue.push([...chain, next]);
    }
  }
  return null;
}

describe("the company's record stays on the server (krizaka-internal#8162)", () => {
  it("no client file reaches the company record", () => {
    const clients = SOURCES.flatMap((dir) => filesOf(join(ROOT, dir))).filter(isClient);
    expect(clients.length).toBeGreaterThan(50);
    const offences = clients
      .map(wayToRecord)
      .filter((chain) => chain !== null)
      .map((chain) => chain.map((p) => (p.startsWith(RECORD) ? p : relative(ROOT, p))).join(" → "));
    expect(offences).toEqual([]);
  });

  it("the walk finds the record through another file", () => {
    expect(wayToRecord(join(ROOT, "lib/settings/display-name.ts"))?.at(-1)).toBe(RECORD);
  });

  it("the walk reads the workspace's own packages and every package of the family", () => {
    const client = join(ROOT, "components/console/StartChecks.tsx");
    expect(moduleOf(fileOf(client, "@verikora/core")!).imports.length).toBeGreaterThan(0);
    expect(wayToRecord(fileOf(client, "@krizaka/settings")!)?.at(-1)).toMatch(/^@krizaka\/org/);
    expect(() => fileOf(client, "@krizaka/no-such-package")).toThrow("cannot be resolved");
  });
});
