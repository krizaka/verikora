import { migrate as runMigrations } from "@krizaka/db";
import { describe, expect, it } from "vitest";

import { MIGRATION_LOCK_KEY } from "./db";
import { withScratchDatabase } from "./migration-testkit";
import { MIGRATIONS } from "./migrations";

/** Every foreign key of the schema leads an index (krizaka-internal#7573): a delete or update of the parent row never scans the child table. */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;

/** « schema.table(col, col) » → why no index is wanted; one reason per line. */
const ALLOWED_WITHOUT_INDEX: Readonly<Record<string, string>> = {
  "public.documents(document_type)":
    "two-value lookup column, not an erasure path: measure before indexing (krizaka-internal#7573 out of scope)",
  "public.documents(retention_policy)":
    "few distinct policies, not an erasure path: measure before indexing (krizaka-internal#7573 out of scope)",
};

const FOREIGN_KEYS_SQL = `
  SELECT n.nspname || '.' || cl.relname AS tbl, array_agg(a.attname::text ORDER BY k.ord) AS cols
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
   WHERE c.contype = 'f'
   GROUP BY c.oid, n.nspname, cl.relname`;

/** The indexes a lookup by the key can use: whole ones, and those that leave out only the rows where the leading column is null (they reference nothing). An expression keeps its place as a null. */
const INDEXES_SQL = `
  SELECT n.nspname || '.' || cl.relname AS tbl, array_agg(a.attname::text ORDER BY k.ord) AS cols
    FROM pg_index i
    JOIN pg_class cl ON cl.oid = i.indrelid
    JOIN pg_class ix ON ix.oid = i.indexrelid
    JOIN pg_am am ON am.oid = ix.relam AND am.amname = 'btree'
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
    LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
   WHERE i.indisvalid AND k.ord <= i.indnkeyatts
   GROUP BY i.indexrelid, n.nspname, cl.relname, i.indpred, i.indrelid
  HAVING i.indpred IS NULL
      OR pg_get_expr(i.indpred, i.indrelid) = '(' || (array_agg(a.attname::text ORDER BY k.ord))[1] || ' IS NOT NULL)'`;

type Columns = { tbl: string; cols: (string | null)[] };

const label = ({ tbl, cols }: Columns) => `${tbl}(${cols.join(", ")})`;
const leads = (index: Columns, key: Columns) =>
  index.tbl === key.tbl &&
  key.cols.length <= index.cols.length &&
  key.cols.every((col) => index.cols.slice(0, key.cols.length).includes(col));

describe.runIf(enabled)("foreign keys and their indexes (krizaka-internal#7573)", () => {
  it("every foreign key leads an index", () =>
    withScratchDatabase("fkindex", async (db) => {
      await runMigrations(db.connect, MIGRATIONS, { lockKey: MIGRATION_LOCK_KEY });
      const keys = (await db.run(FOREIGN_KEYS_SQL)) as unknown as Columns[];
      const indexes = (await db.run(INDEXES_SQL)) as unknown as Columns[];
      const unindexed = keys
        .filter((key) => !indexes.some((index) => leads(index, key)))
        .map(label)
        .filter((line) => !(line in ALLOWED_WITHOUT_INDEX));
      expect(keys.length).toBeGreaterThan(50);
      expect(unindexed).toEqual([]);
    }));

  it("allows only keys that exist and still lack an index", () =>
    withScratchDatabase("fkallow", async (db) => {
      await runMigrations(db.connect, MIGRATIONS, { lockKey: MIGRATION_LOCK_KEY });
      const keys = (await db.run(FOREIGN_KEYS_SQL)) as unknown as Columns[];
      const indexes = (await db.run(INDEXES_SQL)) as unknown as Columns[];
      const stale = Object.keys(ALLOWED_WITHOUT_INDEX).filter((line) => {
        const key = keys.find((candidate) => label(candidate) === line);
        return !key || indexes.some((index) => leads(index, key));
      });
      expect(stale).toEqual([]);
    }));
});
