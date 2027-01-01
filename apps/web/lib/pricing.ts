import { AVAILABILITY, definePrices, UNIT } from "@krizaka/settings";

import { LIMIT } from "./sold";

/**
 * Verikora's price catalogue — its SEED (ADR-009, krizaka/.github#253, verikora#367). Prices are data: the administrator
 * schedules a change from a date on admin.verikora.com (`/config/prices`), every change is audited, a subscription keeps the
 * version it was sold at. These are only the defaults, the grid of ADR-0013 (CAD, plus taxes — the processor adds GST and QST).
 * Nothing but the catalogue (`lib/prices/catalogue.ts`) reads this module; pages, the paywall and the checkout read the catalogue.
 */
export const PRICES = definePrices([
  { product: "verikora", plan: "document", unit: UNIT.document, amountCents: 999, availability: AVAILABILITY.public },
  {
    product: "verikora",
    plan: "agency",
    unit: UNIT.month,
    amountCents: 4900,
    availability: AVAILABILITY.preparing,
    limits: { [LIMIT.included]: 15, [LIMIT.overage]: 300 },
  },
  {
    product: "verikora",
    plan: "firm",
    unit: UNIT.month,
    amountCents: 14900,
    availability: AVAILABILITY.preparing,
    limits: { [LIMIT.included]: 60, [LIMIT.overage]: 200 },
  },
  { product: "verikora", plan: "api", unit: UNIT.document, amountCents: 22, availability: AVAILABILITY.internal },
  {
    product: "verikora",
    plan: "fullFile",
    unit: UNIT.document,
    amountCents: null,
    availability: AVAILABILITY.preparing,
  },
  {
    product: "verikora",
    plan: "backgroundCheck",
    unit: UNIT.document,
    amountCents: null,
    availability: AVAILABILITY.preparing,
  },
  {
    product: "verikora",
    plan: "screening",
    unit: UNIT.document,
    amountCents: null,
    availability: AVAILABILITY.preparing,
  },
]);
