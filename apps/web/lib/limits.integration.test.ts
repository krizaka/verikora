import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { migrate, query } from "./db";
import { limitWith, sweepLimits } from "./limits";

vi.unmock("@krizaka/rate-limit");

/** The windows of the action limits in a real PostgreSQL (krizaka-internal#7768): DATABASE_IT=1 DATABASE_URL=… */
const enabled = process.env.DATABASE_IT === "1" && !!process.env.DATABASE_URL;

describe.runIf(enabled)("the action limits in the database", () => {
  beforeAll(async () => {
    await migrate();
  });
  const WINDOW_SECONDS = 60;
  const request = { headers: new Headers({ "x-forwarded-for": "203.0.113.7" }) };
  /** One call of a counter that lets two through. */
  const hit = (limited: typeof limitWith, counter: string) =>
    limited(counter, request, "somebody", 2, 2, WINDOW_SECONDS);

  it("a window filled before a restart still refuses after it: the counters are in the database", async () => {
    const counter = `restart-${randomUUID()}`;
    await hit(limitWith, counter);
    await hit(limitWith, counter);
    vi.resetModules();
    const restarted = await import("./limits");
    expect(restarted.limitWith, "the module is loaded anew").not.toBe(limitWith);
    await expect(hit(restarted.limitWith, counter)).rejects.toMatchObject({
      status: 429,
      body: { code: "RATE_LIMITED" },
    });
  });

  it("a stored window never shows who it counts, and a very long address is counted too", async () => {
    const counter = `named-${randomUUID()}`;
    const address = `${"a".repeat(310)}@example.test`;
    const attempt = () => limitWith(counter, request, address, 10, 1, WINDOW_SECONDS);
    await attempt();
    await expect(attempt()).rejects.toMatchObject({ status: 429 });
    const keys = await query<{ key: string }>("SELECT key FROM rate_limit.bucket WHERE key LIKE $1", [`${counter}:%`]);
    expect(keys, "one window for the address the request came from, one for its subject").toHaveLength(2);
    expect(keys.filter(({ key }) => /example\.test|203\.0\.113/.test(key))).toEqual([]);
  });

  it("the sweep deletes the ended windows and keeps the open ones", async () => {
    const [ended, open] = [`ended-${randomUUID()}`, `open-${randomUUID()}`];
    await hit(limitWith, ended);
    await hit(limitWith, open);
    await query(
      "UPDATE rate_limit.bucket SET window_start = window_start - interval '1 hour', reset_at = reset_at - interval '1 hour' WHERE key LIKE $1",
      [`${ended}:%`],
    );
    expect(await sweepLimits(new Date())).toBeGreaterThanOrEqual(2);
    const left = (counter: string) => query("SELECT key FROM rate_limit.bucket WHERE key LIKE $1", [`${counter}:%`]);
    expect(await left(ended)).toEqual([]);
    expect(await left(open)).toHaveLength(2);
  });
});
