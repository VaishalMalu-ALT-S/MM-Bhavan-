// Billing rules from the requirements: prices exclude tax, GST 5% split into CGST 2.5% and SGST 2.5%,
// no input credit, service charge off by default, discount applied before tax, bill rounds to the nearest rupee.

export type Line = { id: string; name: string; unitPrice: number; qty: number; taxRate?: number; cancelled?: boolean };

export type Totals = {
  subtotal: number; discount: number; serviceCharge: number;
  taxable: number; cgst: number; sgst: number; roundOff: number; total: number;
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function computeTotals(
  lines: Line[],
  opts: { discountPct?: number; discountFlat?: number; serviceChargePct?: number } = {},
): Totals {
  const live = lines.filter((l) => !l.cancelled && l.qty > 0);
  const subtotal = r2(live.reduce((s, l) => s + l.unitPrice * l.qty, 0));
  let discount = opts.discountFlat ?? (opts.discountPct ? subtotal * (opts.discountPct / 100) : 0);
  discount = r2(Math.min(Math.max(discount, 0), subtotal));
  const serviceCharge = r2(((subtotal - discount) * (opts.serviceChargePct ?? 0)) / 100);

  // tax is worked per line on its share of the discount so mixed tax rates stay correct
  let cgst = 0, sgst = 0;
  for (const l of live) {
    const gross = l.unitPrice * l.qty;
    const share = subtotal ? (gross / subtotal) * discount : 0;
    const base = gross - share + (subtotal ? (gross / subtotal) * serviceCharge : 0);
    const half = (l.taxRate ?? 5) / 2 / 100;
    cgst += base * half;
    sgst += base * half;
  }
  cgst = r2(cgst); sgst = r2(sgst);
  const taxable = r2(subtotal - discount + serviceCharge);
  const exact = taxable + cgst + sgst;
  const total = Math.round(exact);
  return { subtotal, discount, serviceCharge, taxable, cgst, sgst, roundOff: r2(total - exact), total };
}

export const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);

// Payment rules
export type Payment = { mode: "cash" | "upi" | "card" | "wallet" | "credit_account"; amount: number; confirmed: boolean };

export function settlement(total: number, payments: Payment[]) {
  const confirmed = r2(payments.filter((p) => p.confirmed).reduce((s, p) => s + p.amount, 0));
  const pending = r2(payments.filter((p) => !p.confirmed).reduce((s, p) => s + p.amount, 0));
  return { confirmed, pending, due: r2(Math.max(total - confirmed, 0)), paid: confirmed >= total };
}

export function creditCheck(limit: number, outstanding: number, bill: number) {
  const after = outstanding + bill;
  return { ok: after <= limit, after, over: Math.max(after - limit, 0) };
}

export function cashDifference(expected: number, counted: number, limit = 100) {
  const diff = r2(counted - expected);
  return { diff, needsApproval: Math.abs(diff) > limit };
}

export function pointsEarned(total: number, pct = 1) {
  return Math.floor((total * pct) / 100);
}

export function stockStatus(onHand: number, reorderAt: number) {
  return onHand <= reorderAt ? "below_reorder" : "ok";
}

export function validGstin(v: string) {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v);
}
export const validFssai = (v: string) => /^[0-9]{14}$/.test(v);

// ---------------------------------------------------------------------------------------------------
// priceOrder: the full bill calculation (BR-POS-02..05, BR-POS-09, BR-POS-10, BR-DLV-02).
// ---------------------------------------------------------------------------------------------------
export type Channel = "dine_in" | "takeaway" | "own_delivery" | "swiggy" | "zomato";
export type PriceLine = { qty: number; rate: number; taxRate: number; packing?: number; cancelled?: boolean };
export type PriceCtx = {
  regime: "regular" | "composition";          // BR-POS-04
  inclusive: boolean;                          // BR-POS-05
  channel: Channel;
  discountPct?: number; discountFlat?: number; // BR-POS-07 limit is checked by the caller
  pointsValue?: number;                        // loyalty redemption, taken before tax
  serviceChargePct?: number;                   // BR-POS-10, default off
  orderPacking?: number;                       // BR-POS-09 per order type
  deliveryCharge?: number;
  extraTaxRate?: number;                       // rate for order-level charges, defaults to 5
  rounding?: "rupee" | "none";
};
export type Priced = {
  billType: "tax_invoice" | "bill_of_supply";
  lines: { gross: number; base: number; tax: number }[];
  subtotal: number; discount: number; packing: number; serviceCharge: number; deliveryCharge: number;
  taxable: number; cgst: number; sgst: number; platformTax: number; roundOff: number; total: number;
};
const isPlatform = (c: Channel) => c === "swiggy" || c === "zomato";

export function priceOrder(lines: PriceLine[], c: PriceCtx): Priced {
  const live = lines.filter((l) => !l.cancelled && l.qty > 0);
  const noTax = c.regime === "composition";
  const orderRate = noTax ? 0 : (c.extraTaxRate ?? 5);
  const gross = live.map((l) => r2(l.rate * l.qty + (l.packing ?? 0) * l.qty));
  const itemTotal = r2(live.reduce((s, l) => s + l.rate * l.qty, 0));
  const packingItems = r2(live.reduce((s, l) => s + (l.packing ?? 0) * l.qty, 0));
  const sumGross = r2(gross.reduce((s, g) => s + g, 0));

  let discount = c.discountFlat ?? (c.discountPct ? (itemTotal * c.discountPct) / 100 : 0);
  discount = r2(Math.min(Math.max(discount + (c.pointsValue ?? 0), 0), itemTotal));

  // discount spreads over lines by value, so mixed tax rates stay correct
  const net = gross.map((g) => (sumGross ? g - (g / sumGross) * discount : g));
  const baseOf = (amt: number, rate: number) => (c.inclusive && !noTax ? amt / (1 + rate / 100) : amt);

  const serviceCharge = r2((baseOf(r2(itemTotal - discount), live.length ? live[0].taxRate : 5) * (c.serviceChargePct ?? 0)) / 100);
  const orderPacking = r2(c.orderPacking ?? 0), delivery = r2(c.deliveryCharge ?? 0);
  let taxableSum = 0, taxSum = 0;
  const outLines = live.map((l, i) => {
    const rate = noTax ? 0 : l.taxRate;
    const base = baseOf(net[i], rate);
    const tax = noTax ? 0 : c.inclusive ? net[i] - base : base * (rate / 100);
    taxableSum += base; taxSum += tax;
    return { gross: gross[i], base: r2(base), tax: r2(tax) };
  });
  // order level charges are tax-exclusive and taxed at the order rate; service charge follows the order rate too
  for (const extra of [orderPacking, delivery, serviceCharge]) { taxableSum += extra; taxSum += extra * (orderRate / 100); }

  const taxable = r2(taxableSum);
  const platform = isPlatform(c.channel);
  const taxTotal = r2(taxSum);
  const charged = noTax || platform ? 0 : taxTotal;           // BR-POS-04, BR-DLV-02
  const cgst = r2(charged / 2), sgst = r2(charged - cgst);
  const exact = taxable + cgst + sgst;
  const total = c.rounding === "none" ? r2(exact) : Math.round(exact);
  return {
    billType: noTax ? "bill_of_supply" : "tax_invoice", lines: outLines,
    subtotal: itemTotal, discount, packing: r2(packingItems + orderPacking), serviceCharge, deliveryCharge: delivery,
    taxable, cgst, sgst, platformTax: platform && !noTax ? taxTotal : 0, roundOff: r2(total - exact), total,
  };
}

/** Financial year label such as 2026-27 for a date, given the first month of the year (April = 4). */
export function financialYear(d: Date, startMonth = 4) {
  const ist = new Date(d.getTime() + 330 * 60000);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth() + 1;
  const start = m >= startMonth ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
export function businessDate(d: Date) { return new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10); }

/** Whether a serving window (HH:MM:SS strings, IST) includes the moment. Null bounds mean always. */
export function inServingWindow(from: string | null, to: string | null, at: Date) {
  if (!from && !to) return true;
  const ist = new Date(at.getTime() + 330 * 60000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const f = from ? Number(from.slice(0, 2)) * 60 + Number(from.slice(3, 5)) : 0;
  const t = to ? Number(to.slice(0, 2)) * 60 + Number(to.slice(3, 5)) : 1440;
  return f <= t ? mins >= f && mins <= t : mins >= f || mins <= t;
}

/** KDS colour by age against target prep time (BR-KDS-01, AC-KDS-02). */
export function ticketColour(ageSecs: number, targetSecs: number): "green" | "amber" | "red" {
  if (ageSecs > targetSecs) return "red";
  return ageSecs >= targetSecs * 0.75 ? "amber" : "green";
}

/** Convert a quantity in a purchase unit to the base unit (25 kg bag to kg). */
export const toBase = (qty: number, factor: number) => Math.round(qty * factor * 10000) / 10000;

/** Weighted average cost after a receipt (BR-INV-04). Negative stock carries the last known cost. */
export function weightedAvg(onHand: number, avg: number, inQty: number, inCost: number) {
  const base = Math.max(onHand, 0);
  const total = base + inQty;
  return total > 0 ? Math.round(((base * avg + inQty * inCost) / total) * 10000) / 10000 : inCost;
}

/** Royalty statement maths (BR-FIN-01, AC-FIN-01). */
export function royalty(netSales: number, o: { royaltyPct: number; marketingPct: number; minMonthly: number; softwareFee: number }) {
  const royalty = r2((netSales * o.royaltyPct) / 100), marketing = r2((netSales * o.marketingPct) / 100);
  const minimumApplied = o.minMonthly > 0 && royalty < o.minMonthly;
  const royaltyDue = minimumApplied ? o.minMonthly : royalty;
  return { royalty: royaltyDue, marketing, softwareFee: o.softwareFee, minimumApplied, total: r2(royaltyDue + marketing + o.softwareFee) };
}

/** Yield variance percent against expected (BR-PRD-02). */
export const yieldVariance = (expected: number, actual: number) => (expected ? r2(((actual - expected) / expected) * 100) : 0);
