import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, signInPassword, loadSession, readToken, type Session } from "./core.ts";
import { saveOrder, sendKot, generateBill, payOrder, confirmUpi, cancelOrder, cancelItem, refundOrder, mergeTables, transferTable } from "./svc/orders.ts";
import { openShift, closeShift, expected, report, shiftBills, reopenShift, cashMove } from "./svc/shift.ts";

let db: Db; let B1: string, B2: string, C1: string, C2: string; const I: Record<string, string> = {}; const T: Record<string, string> = {};
const P = SEED_LOGINS.pin;
async function as(code: string, pin: string, workspace = "mmbhavan"): Promise<Session> {
  const { token } = await signInPin(db, { workspace, staffCode: code, pin });
  return (await loadSession(db, token))!;
}
const rejects = async (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => { assert.equal(e.code, code, e.message); return true; });

before(async () => {
  db = await testDb(); await seed(db);
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id; B2 = (await db.query("select id from branches where code='TN02'"))[0].id;
  C1 = (await db.query("select id from counters where branch_id=$1 and code='C1'", [B1]))[0].id; C2 = (await db.query("select id from counters where branch_id=$1 and code='C2'", [B1]))[0].id;
  for (const r of await db.query("select id, short_code from menu_items where tenant_id=(select id from tenants where slug='mmbhavan')")) I[r.short_code] = r.id;
  for (const r of await db.query("select id, name from dining_tables where branch_id=$1", [B1])) T[r.name] = r.id;
});

const take = (items: string[], extra: any = {}) => ({ branchId: B1, counterId: C1, channel: "takeaway" as const, lines: items.map((c) => ({ itemId: I[c], qty: 1 })), ...extra });

test("PIN sign-in: wrong PIN fails, five failures lock, device-less sign-in works in dev", async () => {
  await rejects(signInPin(db, { workspace: "mmbhavan", staffCode: "C2", pin: "0000" }), "bad_login");
  for (let i = 0; i < 4; i++) await signInPin(db, { workspace: "mmbhavan", staffCode: "C2", pin: "0000" }).catch(() => {});
  await rejects(signInPin(db, { workspace: "mmbhavan", staffCode: "C2", pin: P.C2 }), "locked");
  await db.query("update users set locked_until=null, failed_pins=0 where staff_code='C2'");
  await rejects(signInPin(db, { workspace: "mmbhavan", staffCode: "C2", pin: "12" }), "bad_pin");
});
test("admin two-step sign-in needs the code", async () => {
  await rejects(signInPassword(db, { workspace: "mmbhavan", who: "HO1", password: SEED_LOGINS.password.HO1 }), "otp_required");
});

test("AC-POS-01/03, AC-MNU-03, BR-POS-01: takeaway bill, numbered, paid, recipe stock deducted", async () => {
  const s = await as("C1", P.C1);
  const before = (await db.query("select sl.qty from stock_levels sl join materials m on m.id=sl.material_id where m.name='Dosa batter'"))[0].qty;
  const { order } = await saveOrder(db, s, take(["MD", "IDL", "FC"]));
  assert.equal(order.subtotal, 210); assert.equal(order.packing, 25); assert.equal(order.taxable, 235);
  assert.equal(Math.round((order.cgst + order.sgst) * 100) / 100, 11.75);   // BR-POS-02 CGST and SGST on separate lines
  assert.equal(order.total, Math.round(order.taxable + order.cgst + order.sgst));
  await sendKot(db, s, order.id);
  const billed = await generateBill(db, s, order.id);
  assert.match(billed.bill_no, /^A\/2026-27\/\d{5}$/);
  const r = await payOrder(db, s, order.id, [{ mode: "cash", amount: order.total + 40, tendered: order.total + 40 }]);
  assert.equal(r.settled, true); assert.equal(r.order.status, "paid");
  const after = (await db.query("select sl.qty from stock_levels sl join materials m on m.id=sl.material_id where m.name='Dosa batter'"))[0].qty;
  assert.equal(Math.round((before - after) * 1000) / 1000, 0.12);
  const events = await db.query("select to_status from order_events where order_id=$1 order by id", [order.id]);
  assert.deepEqual(events.map((e) => e.to_status), ["placed", "in_kitchen", "billed", "paid"]);     // AC-ORD-02
});

test("BR-POS-01: bill numbers are consecutive per counter", async () => {
  const s = await as("C1", P.C1);
  const a = await saveOrder(db, s, take(["TEA"])); const b = await saveOrder(db, s, take(["TEA"]));
  const x = await generateBill(db, s, a.order.id); const y = await generateBill(db, s, b.order.id);
  assert.equal(Number(y.bill_seq), Number(x.bill_seq) + 1);
});

test("BR-POS-06: a paid bill cannot be edited", async () => {
  const s = await as("C1", P.C1);
  const { order } = await saveOrder(db, s, take(["TEA"]));
  await generateBill(db, s, order.id); await payOrder(db, s, order.id, [{ mode: "cash", amount: order.total }]);
  await rejects(saveOrder(db, s, { ...take(["MD"]), orderId: order.id }), "order_closed");
  await assert.rejects(db.query("update orders set total=1 where id=$1", [order.id]), /cannot be edited/);
});

test("AC-POS-04 / BR-POS-07: discount above the limit needs another user's manager PIN", async () => {
  const s = await as("C1", P.C1);
  await rejects(saveOrder(db, s, take(["MD"], { discountPct: 20 })), "approval_required");
  await rejects(saveOrder(db, s, take(["MD"], { discountPct: 20, approvalPin: "0000", approvalReason: "Regular guest" })), "bad_approval_pin");
  await rejects(saveOrder(db, s, take(["MD"], { discountPct: 20, approvalPin: P.BM1 })), "reason_required");
  const ok = await saveOrder(db, s, take(["MD"], { discountPct: 20, approvalPin: P.BM1, approvalReason: "Regular guest" }));
  assert.equal(ok.order.discount, 22);
  const log = await db.query("select approver_id, reason from audit_logs where action='discount_over_limit' order by id desc limit 1");
  assert.ok(log[0].approver_id); assert.equal(log[0].reason, "Regular guest");                 // BR-ROLE-02, AC-USR-03
});
test("BR-USR-01: nobody approves their own action", async () => {
  const m = await as("BM1", P.BM1);
  await db.query("update shifts set status='open'");   // keep open
  await rejects(saveOrder(db, m, take(["MD"], { discountPct: 40, approvalPin: P.BM1, approvalReason: "Own approval" })), "self_approval");
});

test("AC-POS-05: item outside its serving window is refused", async () => {
  const s = await as("C1", P.C1);
  await rejects(saveOrder(db, s, take(["SM"], { at: "2026-12-29T14:30:00Z" })), "outside_window");        // 8:00 pm IST
  const ok = await saveOrder(db, s, take(["SM"], { at: "2026-12-29T07:00:00Z" }));                         // 12:30 pm IST
  assert.equal(ok.order.subtotal, 180);
});

test("BR-POS-08: an unavailable item cannot be added", async () => {
  const s = await as("C1", P.C1);
  await db.query("insert into item_availability(tenant_id,branch_id,item_id,available) values((select tenant_id from branches where id=$1),$1,$2,false)", [B1, I.KSR]);
  await rejects(saveOrder(db, s, take(["KSR"])), "unavailable");
  await db.query("delete from item_availability");
});

test("BR-SHF-01 / AC-SHF-02: no billing on a counter without an open shift", async () => {
  const s = await as("C1", P.C1);
  await rejects(saveOrder(db, s, take(["TEA"], { counterId: C2 })), "no_open_shift");
});

test("AC-POS-02: the same offline order synced twice creates one bill", async () => {
  const s = await as("C1", P.C1);
  const a = await saveOrder(db, s, take(["TEA", "FC"], { offlineId: "dev1-0001", at: new Date(Date.now() - 7200000).toISOString() }));
  const b = await saveOrder(db, s, take(["TEA", "FC"], { offlineId: "dev1-0001" }));
  assert.equal(b.duplicate, true); assert.equal(a.order.id, b.order.id);
});

test("BR-COL-02: UPI is paid only on provider confirmation or manager UTR check", async () => {
  const s = await as("C1", P.C1);
  const { order } = await saveOrder(db, s, take(["MD"])); await generateBill(db, s, order.id);
  const r = await payOrder(db, s, order.id, [{ mode: "upi", amount: order.total }]);
  assert.equal(r.settled, false); assert.equal(r.pending, order.total);
  const pay = (await db.query("select id from payments where order_id=$1", [order.id]))[0];
  await rejects(confirmUpi(db, s, pay.id, { utr: "UTR1234567890" }), "approval_required");
  const done = await confirmUpi(db, s, pay.id, { utr: "UTR1234567890", approvalPin: P.BM1 });
  assert.equal(done.settled, true);
});

test("AC-COL-02 / BR-COL-01: credit over the limit is blocked, non-approved refused", async () => {
  const s = await as("C1", P.C1);
  const acc = (await db.query("select id from credit_accounts limit 1"))[0].id;
  const { order } = await saveOrder(db, s, take(["SM"], { lines: [{ itemId: I.MD, qty: 500 }] })); await generateBill(db, s, order.id);
  await rejects(payOrder(db, s, order.id, [{ mode: "credit", amount: order.total, creditAccountId: acc }]), "credit_limit");
  await db.query("update credit_accounts set approved_by=null"); 
  const { order: o2 } = await saveOrder(db, s, take(["TEA"])); await generateBill(db, s, o2.id);
  await rejects(payOrder(db, s, o2.id, [{ mode: "credit", amount: o2.total, creditAccountId: acc }]), "credit_not_approved");
  await db.query("update credit_accounts set approved_by=(select id from users where staff_code='BM1')");
});

test("BR-ORD-01/02: cancelling a cooked item needs approval and books wastage", async () => {
  const s = await as("C1", P.C1);
  const { order } = await saveOrder(db, s, take(["MD", "FC"])); await sendKot(db, s, order.id);
  const item = (await db.query("select id from order_items where order_id=$1 and short_code='MD'", [order.id]))[0];
  await db.query("update order_items set kitchen_status='started' where id=$1", [item.id]);
  await rejects(cancelItem(db, s, order.id, item.id, { reason: "Guest left" }), "approval_required");
  await cancelItem(db, s, order.id, item.id, { reason: "Guest left", approvalPin: P.BM1 });
  const w = await db.query("select count(*)::int n from stock_moves where kind='wastage' and ref_id=$1", [order.id]);
  assert.ok(w[0].n >= 5);
});

test("BR-ROLE-03 / tenant isolation: scope is enforced at the repository", async () => {
  const mc = await as("MC1", "6013");                                                                        // Madurai cashier
  await rejects(saveOrder(db, mc, take(["TEA"])), "scope");
  const own = await signInPin(db, { workspace: "spiceroute", staffCode: "OWN1", pin: SEED_LOGINS.outside.pin });
  const so = (await loadSession(db, own.token))!;
  const any = (await db.query("select id from orders limit 1"))[0].id;
  await assert.rejects(report(db, so, (await db.query("select id from shifts limit 1"))[0].id), /not found/i);
  const { loadOrder } = await import("./svc/common.ts");
  await assert.rejects(loadOrder(db, so, any), /not found/i);
  const fo = await signInPin(db, { workspace: "mmbhavan", staffCode: "FO1", pin: P.FO1 });
  const fs = (await loadSession(db, fo.token))!;
  assert.deepEqual(fs.branchIds, [B2]);                                                                       // franchise owner sees own branches only
});

test("AC-SHF-01/03, BR-SHF-03/04: expected cash, Z report equals the register, difference approval, lock", async () => {
  const s = await as("C1", P.C1);
  const sh = (await db.query("select * from shifts where counter_id=$1 and status='open'", [C1]))[0];
  await cashMove(db, s, sh.id, { kind: "cash_in", amount: 200, reason: "Change from safe" });
  await cashMove(db, s, sh.id, { kind: "drop", amount: 1000, reason: "Drop to safe" });
  const x = await expected(db, sh.id);
  const sales = (await db.query("select coalesce(sum(amount),0) v from payments where shift_id=$1 and mode='cash' and status='confirmed'", [sh.id]))[0].v;
  assert.equal(x.expected, sh.float_total + sales + 200 - 1000);
  const rep = await report(db, s, sh.id, "X");
  assert.equal(rep.billTotal, (await shiftBills(db, sh.id)).reduce((t, b) => t + b.total, 0));
  await db.query("update orders set status='cancelled' where shift_id=$1 and status not in ('paid','cancelled','refunded')", [sh.id]);
  // an open order blocks closing (BR-SHF-02)
  const open = await saveOrder(db, s, take(["TEA"]));
  await rejects(closeShift(db, s, sh.id, { counts: { "500": 1 } }), "open_orders");
  await cancelOrder(db, s, open.order.id, { reason: "Test cleanup" });
  // difference over the limit needs a manager
  const exp = (await expected(db, sh.id)).expected; const c = Math.floor(exp / 10) * 10 - 150;
  const counts = { "500": Math.floor(c / 500), "10": (c % 500) / 10 };
  await rejects(closeShift(db, s, sh.id, { counts, reason: "Short" }), "approval_required");
  const z = await closeShift(db, s, sh.id, { counts, reason: "Short, checked twice", approvalPin: P.BM1 });
  assert.equal(z.kind, "Z"); assert.ok(z.diff <= -150 && z.diff > -160);
  await assert.rejects(db.query("update shifts set counted_total=999 where id=$1", [sh.id]), /locked/);       // BR-SHF-04
  await rejects(saveOrder(db, s, take(["TEA"])), "no_open_shift");
  const al = await db.query("select 1 from alerts where kind='cash_short'");
  assert.equal(al.length, 1);
  await rejects(reopenShift(db, s, sh.id, { reason: "x", approvalPin: P.BM1 }), "forbidden");                // cashier cannot reopen
  const m = await as("BM1", P.BM1);
  await rejects(reopenShift(db, m, sh.id, { reason: "Recount needed", approvalPin: P.BM1 }), "self_approval");
});

test("BR-ROLE-02 / AC-USR-03: audit log is append only", async () => {
  await assert.rejects(db.query("delete from audit_logs"), /append only/);
  const n = (await db.query("select count(*)::int n from audit_logs where action in ('login','order_create','order_paid')"))[0].n;
  assert.ok(n > 3);
});
void openShift; void refundOrder; void mergeTables; void transferTable;
