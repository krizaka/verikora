import { readFileSync } from "node:fs";

import type { StripeCall } from "@krizaka/payments";
import { describe, expect, it } from "vitest";

import { PRICE, SOLD, SOLD_KINDS } from "../pricing";
import { LiveRefused, PORTAL, PROCESSOR_PLANS, processorCatalogue, syncProcessorPrices } from "./price-sync";

const ENTRIES = [
  { key: PRICE.document, amountCents: 999, availability: "public", currency: "CAD" },
  { key: PRICE.agency, amountCents: 4900, availability: "preparing", currency: "CAD" },
  { key: PRICE.firm, amountCents: 14900, availability: "preparing", currency: "CAD" },
  { key: PRICE.api, amountCents: null, availability: "internal", currency: "CAD" },
];
/** The subscriptions put on sale (a scheduled change): the processor then gets their price. */
const ON_SALE = ENTRIES.map((e) => (e.key === PRICE.document ? e : { ...e, availability: "public" }));

/** The products as a former run of this catalogue left them: tagged with their sold kind, named as the catalogue says. */
const TAGGED_PRODUCTS = SOLD_KINDS.map((kind) => ({
  id: `prod_${SOLD[kind].lookupKey}`,
  name: PROCESSOR_PLANS[kind].name,
  metadata: { product: "verikora", kind },
}));

type FakeProduct = { id: string; name: string; metadata: Record<string, string> };
type FakePrice = { id: string; lookup_key: string; unit_amount: number; currency: string; product: string };

/** A processor that keeps what it is sent, so a second run reads what the first one wrote. */
function fakeProcessor(products: FakeProduct[], prices: FakePrice[]) {
  const writes: string[] = [];
  const answers: Record<string, (params: Record<string, unknown>) => Record<string, unknown>> = {
    "GET /v1/products": () => ({ data: products }),
    "GET /v1/prices": (params) => ({
      data: prices.filter((p) => (params.lookup_keys as string[]).includes(p.lookup_key)),
    }),
    "GET /v1/billing_portal/configurations": () => ({ data: [{ active: true, metadata: { product: "verikora" } }] }),
    "POST /v1/prices": (params) => {
      const price = { ...(params as Omit<FakePrice, "id">), id: `price_${prices.length + 1}` };
      prices.push(price);
      return price;
    },
  };
  const call: StripeCall = async (method, path, params = {}) => {
    if (method === "POST") {
      writes.push(path);
    }
    const product = products.find((p) => method === "POST" && path === `/v1/products/${p.id}`);
    if (product) {
      return Object.assign(product, params);
    }
    return answers[`${method} ${path}`]?.(params) ?? { id: "x", data: [] };
  };
  return { call, writes };
}

describe("the processor follows the catalogue (verikora#548)", () => {
  it("creates no processor price for the subscriptions while they are « soon » (founder, 2026-11-12)", () => {
    expect(processorCatalogue(ENTRIES).plans.map((p) => p.lookupKey)).toEqual(["verikora_dossier_grid_cad"]);
  });

  it("builds the sold plans from the entries on sale: integer cents, monthly for subscriptions, nothing for an entry on quote", () => {
    const { plans } = processorCatalogue(ON_SALE);
    expect(plans.map((p) => [p.lookupKey, p.amount, p.currency, p.interval])).toEqual([
      ["verikora_dossier_grid_cad", 999, "cad", undefined],
      ["verikora_agency_monthly_pilot_cad", 4900, "cad", "month"],
      ["verikora_firm_monthly_pilot_cad", 14900, "cad", "month"],
    ]);
    expect(
      processorCatalogue(ON_SALE.map((e) => (e.key === PRICE.firm ? { ...e, amountCents: null } : e))).plans,
    ).toHaveLength(2);
  });

  it("names, tax codes and portal are those of deploy/payments-catalogue.json (one source for the setup command and the sync)", () => {
    const file = JSON.parse(
      readFileSync(new URL("../../../../deploy/payments-catalogue.json", import.meta.url), "utf8"),
    ) as { plans: { lookupKey: string; name: string; taxCode: string }[]; portal: unknown };
    const built = processorCatalogue(ENTRIES).plans;
    const all = processorCatalogue(ON_SALE).plans;
    expect(built.map((p) => p.lookupKey)).toEqual(file.plans.map((p) => p.lookupKey));
    expect(file.plans.map((p) => [p.lookupKey, p.name, p.taxCode])).toEqual(
      built.map((p) => [p.lookupKey, p.name, p.taxCode]),
    );
    expect(file.portal).toEqual(PORTAL);
    expect(all.map((p) => p.name)).toEqual(Object.values(PROCESSOR_PLANS).map((p) => p.name));
  });

  it("each plan carries its sold kind, the same in deploy/payments-catalogue.json", () => {
    const { plans } = processorCatalogue(ON_SALE);
    expect(plans.map((p) => [p.lookupKey, p.kind])).toEqual(SOLD_KINDS.map((kind) => [SOLD[kind].lookupKey, kind]));
    const file = JSON.parse(
      readFileSync(new URL("../../../../deploy/payments-catalogue.json", import.meta.url), "utf8"),
    ) as { plans: { lookupKey: string; kind?: string }[] };
    expect(file.plans.map((p) => p.kind)).toEqual(
      file.plans.map((p) => plans.find((built) => built.lookupKey === p.lookupKey)?.kind),
    );
  });

  it("a moved lookup key keeps the product of its sold kind, and a second run writes nothing", async () => {
    const products = [
      { id: "prod_dossier", name: "An older name", metadata: { product: "verikora", kind: "document" } },
    ];
    const prices = [
      {
        id: "price_1",
        lookup_key: "verikora_dossier_older_key",
        unit_amount: 999,
        currency: "cad",
        product: "prod_dossier",
      },
    ];
    const { call, writes } = fakeProcessor(products, prices);
    await syncProcessorPrices({ call, mode: "test" }, ENTRIES);
    expect(writes).toEqual(["/v1/products/prod_dossier", "/v1/prices"]);
    expect(products.map((p) => p.name)).toEqual([PROCESSOR_PLANS.document.name]);
    expect(prices.map((p) => p.product)).toEqual(["prod_dossier", "prod_dossier"]);
    writes.length = 0;
    await syncProcessorPrices({ call, mode: "test" }, ENTRIES);
    expect(writes).toEqual([]);
  });

  it("refuses a live key before writing anything", async () => {
    const calls: string[] = [];
    const call: StripeCall = async (method, path) => {
      calls.push(`${method} ${path}`);
      return {};
    };
    await expect(syncProcessorPrices({ call, mode: "live" }, ENTRIES)).rejects.toBeInstanceOf(LiveRefused);
    expect(calls).toEqual([]);
  });

  it("in test mode a changed amount gives a new processor price and an equal one is left alone", async () => {
    const posts: string[] = [];
    const existing: Record<string, number> = {
      verikora_dossier_grid_cad: 999,
      verikora_agency_monthly_pilot_cad: 4900,
      verikora_firm_monthly_pilot_cad: 14900,
    };
    const call: StripeCall = async (method, path, params) => {
      if (method === "POST") posts.push(path);
      if (path === "/v1/prices" && method === "GET") {
        const key = (params?.lookup_keys as string[])[0] ?? "";
        return {
          data:
            existing[key] === undefined
              ? []
              : [{ id: `price_${key}`, unit_amount: existing[key], currency: "cad", product: `prod_${key}` }],
        };
      }
      if (path === "/v1/products" && method === "GET") {
        return { data: TAGGED_PRODUCTS };
      }
      if (path === "/v1/billing_portal/configurations" && method === "GET")
        return { data: [{ active: true, metadata: { product: "verikora" } }] };
      return { id: "x", data: [] };
    };
    const same = await syncProcessorPrices({ call, mode: "test" }, ON_SALE);
    expect(same.prices.map((p) => p.status)).toEqual(["exists", "exists", "exists"]);
    expect(posts).toEqual([]);
    const changed = await syncProcessorPrices(
      { call, mode: "test" },
      ON_SALE.map((e) => (e.key === PRICE.agency ? { ...e, amountCents: 5900 } : e)),
    );
    expect(changed.prices.find((p) => p.lookupKey === "verikora_agency_monthly_pilot_cad")?.status).toBe("repriced");
    expect(posts).toEqual(["/v1/prices"]);
  });
});
