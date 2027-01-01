import { createHmac } from "node:crypto";

import { sessionSecret } from "@/lib/env";

/**
 * How a stored limit window names whom it counts. The address a request comes from
 * and its subject, often a person's e-mail address, are personal data: each is kept as a keyed hash, of one
 * length whatever was typed, and the same whatever its case.
 */
export const limitSubject = (subject: string): string =>
  createHmac("sha256", sessionSecret()).update(subject.toLowerCase()).digest("hex");
