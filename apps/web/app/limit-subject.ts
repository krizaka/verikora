import { createHmac } from "node:crypto";

import { sessionSecret } from "@/lib/env";

/**
 * How a stored limit window names whom it counts. A subject is often a person's e-mail address: it is kept as a keyed hash, of one
 * length whatever was typed, and the same whatever its case.
 */
export const limitSubject = (subject: string): string =>
  createHmac("sha256", sessionSecret()).update(subject.toLowerCase()).digest("hex");
