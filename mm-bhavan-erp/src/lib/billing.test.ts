import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTotals, settlement, creditCheck, cashDifference, pointsEarned, validGstin, validFssai } from "./billing.ts";

test("5% GST split evenly, rounds to rupee", () => {
  const t = computeTotals([{ id: "a", name: "Dosa", unitPrice: 95, qty: 2 }]);
  assert.equal(t.subtotal, 190); assert.equal(t.cgst, 4.75); assert.equal(t.sgst, 4.75);
  assert.equal(t.total, 200); assert.equal(t.roundOff, 0.5);
});
test("discount is taken before tax and never exceeds subtotal", () => {
  const t = computeTotals([{ id: "a", name: "Meals", unitPrice: 180, qty: 1 }], { discountPct: 10 });
  assert.equal(t.discount, 18); assert.equal(t.cgst, 4.05);
  assert.equal(computeTotals([{ id: "a", name: "x", unitPrice: 50, qty: 1 }], { discountFlat: 999 }).total, 0);
});
test("cancelled and zero quantity lines are ignored", () => {
  const t = computeTotals([{ id: "a", name: "x", unitPrice: 100, qty: 1, cancelled: true }, { id: "b", name: "y", unitPrice: 40, qty: 0 }]);
  assert.equal(t.total, 0);
});
test("service charge is off by default", () => {
  assert.equal(computeTotals([{ id: "a", name: "x", unitPrice: 100, qty: 1 }]).serviceCharge, 0);
  assert.equal(computeTotals([{ id: "a", name: "x", unitPrice: 100, qty: 1 }], { serviceChargePct: 10 }).serviceCharge, 10);
});
test("unconfirmed UPI does not settle a bill", () => {
  const s = settlement(549, [{ mode: "upi", amount: 549, confirmed: false }]);
  assert.equal(s.paid, false); assert.equal(s.due, 549); assert.equal(s.pending, 549);
  assert.equal(settlement(549, [{ mode: "upi", amount: 549, confirmed: true }]).paid, true);
});
test("split payment covers total", () => {
  assert.equal(settlement(500, [{ mode: "cash", amount: 200, confirmed: true }, { mode: "card", amount: 300, confirmed: true }]).paid, true);
});
test("credit limit", () => {
  assert.equal(creditCheck(5000, 2160, 3200).ok, false);
  assert.equal(creditCheck(5000, 2160, 3200).over, 360);
  assert.equal(creditCheck(5000, 2160, 800).ok, true);
});
test("cash difference over 100 needs approval", () => {
  assert.equal(cashDifference(8270, 8260).needsApproval, false);
  assert.equal(cashDifference(8270, 8120).needsApproval, true);
});
test("points are 1 percent of bill, whole points", () => { assert.equal(pointsEarned(549), 5); });
test("GSTIN and FSSAI formats", () => {
  assert.equal(validGstin("33AAFCS1234A1Z5"), true); assert.equal(validGstin("33AAFCS1234A1"), false);
  assert.equal(validFssai("11223344556677"), true); assert.equal(validFssai("1122"), false);
});

import { priceOrder, financialYear, inServingWindow, ticketColour, weightedAvg, royalty, yieldVariance, toBase } from "./billing.ts";
const base = { regime: "regular" as const, inclusive: false, channel: "takeaway" as const };
test("BR-POS-02/03: 5% GST as CGST + SGST, total rounded with round-off shown", () => {
  const p = priceOrder([{ qty: 2, rate: 95, taxRate: 5 }], base);
  assert.equal(p.cgst, 4.75); assert.equal(p.sgst, 4.75); assert.equal(p.total, 200); assert.equal(p.roundOff, 0.5); assert.equal(p.billType, "tax_invoice");
});
test("BR-POS-04: composition scheme issues bill of supply with no tax", () => {
  const p = priceOrder([{ qty: 1, rate: 110, taxRate: 5 }], { ...base, regime: "composition" });
  assert.equal(p.billType, "bill_of_supply"); assert.equal(p.cgst + p.sgst, 0); assert.equal(p.total, 110);
});
test("BR-POS-05: tax-inclusive prices back out the tax", () => {
  const p = priceOrder([{ qty: 1, rate: 105, taxRate: 5 }], { ...base, inclusive: true });
  assert.equal(p.taxable, 100); assert.equal(p.cgst, 2.5); assert.equal(p.total, 105);
});
test("BR-POS-09/10: packing and service charge are separate lines and taxed", () => {
  const p = priceOrder([{ qty: 2, rate: 100, taxRate: 5, packing: 5 }], { ...base, serviceChargePct: 10 });
  assert.equal(p.packing, 10); assert.equal(p.serviceCharge, 20); assert.equal(p.taxable, 230);
  assert.equal(priceOrder([{ qty: 1, rate: 100, taxRate: 5 }], base).serviceCharge, 0);
});
test("BR-DLV-02: aggregator sales are in turnover but GST is not charged again", () => {
  const p = priceOrder([{ qty: 1, rate: 200, taxRate: 5 }], { ...base, channel: "swiggy" });
  assert.equal(p.cgst + p.sgst, 0); assert.equal(p.platformTax, 10); assert.equal(p.total, 200);
});
test("loyalty points value and discount are taken before tax", () => {
  const p = priceOrder([{ qty: 1, rate: 200, taxRate: 5 }], { ...base, discountPct: 10, pointsValue: 20 });
  assert.equal(p.discount, 40); assert.equal(p.taxable, 160); assert.equal(p.total, 168);
});
test("financial year rolls over on 1 April IST", () => {
  assert.equal(financialYear(new Date("2027-03-31T19:00:00Z")), "2027-28");   // 1 Apr 00:30 IST
  assert.equal(financialYear(new Date("2027-03-31T10:00:00Z")), "2026-27");
});
test("AC-POS-05: serving window", () => {
  assert.equal(inServingWindow("11:30:00", "15:30:00", new Date("2026-12-30T10:00:00Z")), true);  // 15:30 IST
  assert.equal(inServingWindow("11:30:00", "15:30:00", new Date("2026-12-30T10:31:00Z")), false);
  assert.equal(inServingWindow(null, null, new Date()), true);
});
test("AC-KDS-02: ticket colour", () => {
  assert.equal(ticketColour(100, 300), "green"); assert.equal(ticketColour(240, 300), "amber"); assert.equal(ticketColour(301, 300), "red");
});
test("BR-INV-04 weighted average, unit conversion", () => {
  assert.equal(weightedAvg(10, 50, 10, 70), 60); assert.equal(weightedAvg(-3, 50, 10, 70), 70); assert.equal(toBase(2, 25), 50);
});
test("AC-FIN-01 royalty with minimum", () => {
  const r = royalty(100000, { royaltyPct: 5, marketingPct: 1, minMonthly: 8000, softwareFee: 2000 });
  assert.equal(r.royalty, 8000); assert.equal(r.minimumApplied, true); assert.equal(r.total, 11000);
});
test("BR-PRD-02 yield variance", () => { assert.equal(yieldVariance(40, 38), -5); });
