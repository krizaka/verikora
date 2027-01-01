/**
 * A browser request that changes state and carries the session cookie must come from this site (verikora#358): the session cookie is
 * SameSite=Lax, which is a second line, not the only one. A request without the session cookie (a bearer, an API key, webhook, signed link) is not
 * ambient authority and is never refused here; neither is a read.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface WriteFacts {
  method: string;
  /** The session cookie is the only ambient authority; any other cookie gives no access. */
  hasSessionCookie: boolean;
  origin: string | null;
  fetchSite: string | null;
  /** The hosts this deployment answers as (the Host header and the public address's). */
  ownHosts: readonly string[];
}

const hostOf = (origin: string): string | null => {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
};

export function isCrossSiteWrite(facts: WriteFacts): boolean {
  if (SAFE_METHODS.has(facts.method.toUpperCase()) || !facts.hasSessionCookie) {
    return false;
  }
  if (facts.origin !== null) {
    const host = hostOf(facts.origin);
    return host === null || !facts.ownHosts.map((h) => h.toLowerCase()).includes(host);
  }
  return facts.fetchSite === "cross-site";
}
