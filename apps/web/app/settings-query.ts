import { query } from "@/lib/db";
import { readEnv } from "@/lib/env";

/**
 * Where the settings are read from. A deployment without a database (a closed production) stored nothing: a read finds no row, so the
 * registry's defaults answer. A write fails there as any query does.
 */
export const settingsQuery: typeof query = async (sql, values) =>
  readEnv().DATABASE_URL || !/^\s*select\b/i.test(sql) ? query(sql, values) : [];
