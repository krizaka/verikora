// The PRE_DEPLOY job of the verikora-dev app (krizaka-internal#3442): applies the migrations not applied yet (lib/db.ts `migrate`,
// under its advisory lock), prints what ran, exits 1 on any failure so App Platform stops the deploy and keeps the running version.
import { migrate, pool } from "../lib/db";

try {
  const applied = await migrate();
  await pool().end();
  console.log(applied.length ? `migrated: ${applied.join(", ")}` : "migrated: nothing to apply");
  process.exit(0);
} catch (error) {
  console.error(`migration failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 600));
  process.exit(1);
}
