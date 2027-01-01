import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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

const known = new Map<string, string[]>();
/** What a file imports at run time: its static imports and re-exports, and its `import("…")`. */
const importsOf = (path: string): string[] => {
  const before = known.get(path);
  if (before) {
    return before;
  }
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const declared = ts.isImportDeclaration(node) || ts.isExportDeclaration(node);
    if (declared && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && !isTypeOnly(node)) {
      found.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [target] = node.arguments;
      if (target && ts.isStringLiteral(target)) {
        found.push(target.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  known.set(path, found);
  return found;
};

const FAMILY = /^(@krizaka\/[\w-]+)(\/.+)?$/;
/** The file of one of our packages a specifier names, by the package's own `exports`: a package may bring the record too. */
const packageFile = (specifier: string): string | null => {
  const [, name, entry = ""] = FAMILY.exec(specifier) ?? [];
  if (!name) {
    return null;
  }
  const folder = join(ROOT, "node_modules", name);
  if (!existsSync(folder)) {
    return null;
  }
  const { exports } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
    exports?: Record<string, { import?: string } | string>;
  };
  const target = exports?.[`.${entry}`];
  const file = typeof target === "string" ? target : target?.import;
  return file ? join(folder, file) : null;
};

const fileOf = (from: string, specifier: string): string | null => {
  if (FAMILY.test(specifier)) {
    return packageFile(specifier);
  }
  const base = specifier.startsWith("@/")
    ? join(ROOT, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null;
  return base && (EXTENSIONS.map((e) => base + e).find((p) => existsSync(p) && statSync(p).isFile()) ?? null);
};

const isClient = (path: string) =>
  /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\s*)*["']use client["']/.test(readFileSync(path, "utf8"));
/** A server action's file never travels: the browser receives a reference. */
const staysOnServer = (path: string) => /^\s*["']use server["']/.test(readFileSync(path, "utf8"));

/** The chain from a client file to the record, or null. */
function wayToRecord(start: string): string[] | null {
  const queue = [[start]];
  const seen = new Set([start]);
  for (let chain = queue.shift(); chain; chain = queue.shift()) {
    const file = chain.at(-1)!;
    for (const specifier of importsOf(file)) {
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
});
