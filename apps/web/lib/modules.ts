import { apiKeysSchema } from "@krizaka/api-keys";
import { auditSchema } from "@krizaka/audit";
import { accountsSchema, sessionsSchema, signupInvitationsSchema } from "@krizaka/auth";
import { couponsSchema } from "@krizaka/coupons";
import { creditsSchema } from "@krizaka/credits";
import type { ComposedModule } from "@krizaka/db";
import { mailSchema } from "@krizaka/mail";
import { workspaceSchema } from "@krizaka/organize";
import { paymentsSchema } from "@krizaka/payments";
import { privacySchema } from "@krizaka/privacy";
import { rateLimitSchema } from "@krizaka/rate-limit";
import { pricesSchema, settingsSchema } from "@krizaka/settings";
import { storageSchema } from "@krizaka/storage/provider-admin";
import { webhooksSchema } from "@krizaka/webhooks";

import { WORKSPACE } from "./workspace/decl";

/**
 * The Krizaka modules whose tables this database holds, with the product table each one points at. Their SQL ran before
 * `@krizaka/db` (0016, 0021, 0023, 0029, 0033, 0034): migration 0036 adopts them (the sessions table, 0001, by 0038) (`ADOPTED`; `EMITTED` are written by `emitMigration`) (markers only, no DDL), and `assertModules`
 * refuses to start on a database that lacks a version the code needs (`instrumentation.ts`). `lib/modules.test.ts` holds the
 * migration to this list.
 */
export const ADOPTED: readonly ComposedModule[] = [
  { schema: settingsSchema, context: { tables: {} } },
  { schema: pricesSchema, context: { tables: {} } },
  { schema: accountsSchema(), context: { tables: { accounts: "accounts" } } },
  { schema: sessionsSchema, context: { tables: { accounts: "accounts" } } },
  { schema: apiKeysSchema, context: { tables: { owner: "accounts" } } },
  { schema: webhooksSchema, context: { tables: { owner: "accounts" } } },
  { schema: workspaceSchema(WORKSPACE), context: { tables: {} } },
];

/** The modules whose tables this product created through `emitMigration` (committed in its own sequence): `audit` (0037, verikora#259), `credits` (0050, verikora#261), `privacy` (0051, verikora#264), `payments` and `coupons` (0052, verikora#262), `storage` (0058, verikora#523: the admin's providers), `auth_signup_invitations` (0004, krizaka-internal#3230: the admin's invitations to a closed sign-up), `rate_limit` (0013, krizaka-internal#7768: the windows of the action limits), `mail` (0015 and 0016, krizaka-internal#8782: the delivery log, the suppressions, the links already mailed). */
export const EMITTED: readonly ComposedModule[] = [
  { schema: auditSchema, context: { tables: { owner: "accounts" } } },
  { schema: creditsSchema, context: { tables: { owner: "accounts" } } },
  { schema: privacySchema, context: { tables: {} } },
  { schema: paymentsSchema, context: { tables: {} } },
  { schema: couponsSchema, context: { tables: { owner: "accounts" } } },
  { schema: storageSchema, context: { tables: {} } },
  { schema: signupInvitationsSchema, context: { tables: {} } },
  { schema: rateLimitSchema, context: { tables: {} } },
  { schema: mailSchema, context: { tables: {} } },
];

export const MODULES: readonly ComposedModule[] = [...ADOPTED, ...EMITTED];
