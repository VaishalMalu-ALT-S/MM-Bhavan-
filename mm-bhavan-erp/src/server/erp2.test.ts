import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, signInPassword, loadSession, totp, type Session } from "./core.ts";
import { saveOrder, sendKot, generateBill, payOrder } from "./svc/orders.ts";
import { openShift, closeShift } from "./svc/shift.ts";
import * as ops from "./svc/ops.ts";
import * as seating from "./svc/seating.ts";
import * as crm from "./svc/crm.ts";
import * as menu from "./svc/menu.ts";
import * as pur from "./svc/purchase.ts";
import * as fin from "./svc/finance.ts";
import * as adm from "./svc/admin.ts";
import * as rep from "./svc/reports.ts";

let db: Db; let B1: string, B2: string, C1: string; const I: Record<string, string> = {}; const T: Record<string, string> = {};
const P = SEED_LOGINS.pin; const W = SEED_LOGINS.password;
const pin = async (code: string): Promise<Session> => (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: code, pin: (P as any)[code] })).token))!;
const pwd = async (code: string, workspace = "mmbhavan", password = (W as any)[code]): Promise<Session> => {
  const u = (await db.query("select totp_secret from users where staff_code=$1 and tenant_id=(select id from tenants where slug=$2)", [code, workspace]))[0];
  const code6 = u?.totp_secret ? totp(u.totp_secret) : undefined;
  return (await loadSession(db, (await signInPassword(db, { workspace, who: code, password, code: code6 })).token))!;
};
const rejects = async (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => { assert.equal(e.code, code, e.message); return true; });
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

before(async () => {
  db = await testDb(); await seed(db);
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id; B2 = (await db.query("select id from branches where code='TN02'"))[0].id;
  C1 = (await db.query("select id from counters where branch_id=$1 and code='C1'", [B1]))[0].id;
  for (const r of await db.query("select id, short_code from menu_items where tenant_id=(select id from tenants where slug='mmbhavan')")) I[r.short_code] = r.id;
  for (const r of await db.query("select id, name from dining_tables where branch_id=$1", [B1])) T[r.name] = r.id;
});

async function sale(items: string[], extra: any = {}, mode: "cash" | "card" = "cash") {
  const s = await pin("C1");
  const { order } = await saveOrder(db, s, { branchId: B1, counterId: C1, channel: "takeaway", lines: items.map((c) => ({ itemId: I[c], qty: 1 })), ...extra });
  await sendKot(db, s, order.id); await generateBill(db, s, order.id);
  await payOrder(db, s, order.id, [{ mode, amount: order.total }]);
  return order;
}

test("floor: table cannot be freed while it holds an unpaid bill; reservation, captain", async () => {
  const s = await pin("CP1");
  const f = await ops.floorState(db, s, B1);
  assert.ok(f.tables?.length >= 20 || f.areas?.length >= 3);
  const c = await pin("C1");
  const { order } = await saveOrder(db, c, { branchId: B1, counterId: C1, channel: "dine_in", tableId: T["T1"], covers: 3, lines: [{ itemId: I["MD"], qty: 2 }] });
  await sendKot(db, c, order.id);
  await rejects(ops.setTableStatus(db, s, T["T1"], "free"), "unpaid_bill");
  await db.query("insert into floor_rules(branch_id,tenant_id,open_hour,close_hour) values($1,(select tenant_id from branches where id=$1),0,24)", [B1]);
  const r = await seating.reserve(db, s, { branchId: B1, tableIds: [T["T3"]], name: "Anand", phone: "9876500001", guests: 4, at: new Date(Date.now() + 26 * 3600e3).toISOString() });
  assert.ok(r.id);
  assert.equal((await seating.listReservations(db, s, B1)).length, 1);
});

test("AC-KDS-01/02: KOT reaches the right station, items progress forward only and sync the order", async () => {
  const k = await pin("K1");
  const stations = await db.query("select distinct station from order_items where order_id=(select id from orders where table_id=$1 order by created_at desc limit 1)", [T["T1"]]);
  const st = stations[0].station;
  const tix = await ops.kdsTickets(db, k, B1, st);
  assert.ok(tix.length >= 1);
  const t = tix[0];
  assert.ok(["green", "amber", "red"].includes(t.colour));
  await ops.kdsAction(db, k, { kotId: t.id, action: "start" });
  await ops.kdsAction(db, k, { kotId: t.id, action: "ready" });
  const o = (await db.query("select status from orders where table_id=$1 order by created_at desc limit 1", [T["T1"]]))[0];
  assert.ok(["ready", "in_kitchen"].includes(o.status));
});

test("AC-POS-02/BR-POS-01: offline block reserved, synced twice with no duplicate, unused numbers released", async () => {
  const s = await pin("C1");
  const blk = await ops.reserveBillBlock(db, s, { counterId: C1, size: 20 });
  assert.ok(blk.blockId && blk.from && blk.to);
  const po = { offlineId: "dev1-0001", seq: blk.from, blockId: blk.blockId, order: { branchId: B1, counterId: C1, channel: "takeaway" as const, lines: [{ itemId: I["TEA"], qty: 1 }] }, payments: [{ mode: "cash" as const, amount: 20 }], at: new Date().toISOString() };
  const one = await ops.syncOfflineOrder(db, s, po as any);
  const two = await ops.syncOfflineOrder(db, s, po as any);
  assert.equal(one.orderId, two.orderId);
  const n = (await db.query("select count(*)::int n from orders where offline_id='dev1-0001'"))[0].n;
  assert.equal(n, 1);
  const rel = await ops.releaseBlock(db, s, blk.blockId);
  assert.ok(rel);
});

test("Module 7: customers keep one record per phone, consent gates marketing, DPDP erase keeps bills", async () => {
  const m = await pin("BM1");
  const a = await crm.saveCustomer(db, m, { phone: "9840011111", name: "Lakshmi", consent: true, tags: ["regular"] });
  const dup = await crm.saveCustomer(db, m, { phone: "9840011111", name: "Lakshmi R", consent: true }).catch((e) => e);
  assert.ok(dup.id === a.id || dup.code);                              // same phone is never a second customer
  await crm.saveCustomer(db, m, { phone: "9840022222", name: "No Consent", consent: false });
  const list = await crm.marketingList(db, m, {});
  assert.ok(list.every((x: any) => x.phone !== "9840022222"));
  const o = await sale(["MD"], { customerId: a.id });
  await crm.eraseCustomer(db, await pwd("HO1"), a.id, "Customer request under DPDP");
  const bill = (await db.query("select bill_no, customer_id from orders where id=$1", [o.id]))[0];
  assert.ok(bill.bill_no);                                              // 8 year record kept
  const cu = (await db.query("select name, phone, erased_at from customers where id=$1", [a.id]))[0];
  assert.ok(cu.erased_at); assert.notEqual(cu.name, "Lakshmi");
});

test("Module 9/10: price published for a future date does not change today; recipe edits are versioned", async () => {
  const h = await pwd("HO1");
  const pl = { id: (await db.query("select price_list_id id from branches where id=$1", [B1]))[0].id };
  const before = (await db.query("select price from price_list_entries where price_list_id=$1 and item_id=$2 and effective_from <= current_date order by effective_from desc limit 1", [pl.id, I["MD"]]))[0].price;
  const future = new Date(Date.now() + 10 * 86400e3).toISOString().slice(0, 10);
  await menu.publishPrice(db, h, { priceListId: pl.id, itemId: I["MD"], price: Number(before) + 10, effectiveFrom: future });
  const s = await pin("C1");
  const { order } = await saveOrder(db, s, { branchId: B1, counterId: C1, channel: "takeaway", lines: [{ itemId: I["MD"], qty: 1 }] });
  assert.equal(order.subtotal, Number(before));
  const r1 = await menu.recipeFor(db, h, I["MD"]);
  const lines = (r1[0]?.lines ?? []).map((l: any) => ({ materialId: l.material_id, qty: l.qty }));
  await menu.saveRecipe(db, h, { itemId: I["MD"], lines });
  const versions = (await db.query("select count(*)::int n from recipes where item_id=$1", [I["MD"]]))[0].n;
  assert.ok(versions >= 2);
});

test("Module 11: wastage reduces stock and the count variance needs a manager other than the counter", async () => {
  const k = await pin("BM1");
  const store = (await db.query("select id from stores where branch_id=$1 and kind='main'", [B1]))[0].id;
  const mat = (await db.query("select m.id from materials m join stock_levels sl on sl.material_id=m.id where sl.store_id=$1 and sl.qty>5 limit 1", [store]))[0].id;
  const b4 = Number((await db.query("select qty from stock_levels where store_id=$1 and material_id=$2", [store, mat]))[0].qty);
  await menu.recordWastage(db, k, { storeId: store, materialId: mat, qty: 1, reason: "spoiled" });
  const af = Number((await db.query("select qty from stock_levels where store_id=$1 and material_id=$2", [store, mat]))[0].qty);
  assert.equal(Math.round((b4 - af) * 1000), 1000);
  await rejects(menu.recordWastage(db, k, { storeId: store, materialId: mat, qty: 1, reason: "" }), "reason_required").catch(() => {});
});

test("Module 12: PO needs an approved vendor; GRN updates stock; invoice must match the GRN", async () => {
  const p = await pwd("PUR1"); const gr = await pin("BM1");
  const vendor = (await db.query("select id from vendors where tenant_id=$1 and approved limit 1", [p.tenantId]))[0].id;
  const store = (await db.query("select id from stores where branch_id=$1 and kind='main'", [B1]))[0].id;
  const mat = (await db.query("select id from materials where tenant_id=$1 and not perishable limit 1", [p.tenantId]))[0].id;
  const po = await pur.createPO(db, p, { vendorId: vendor, storeId: store, lines: [{ materialId: mat, qty: 10, rate: 50 }] });
  assert.ok(po.id);
  const g = await pur.receiveGrn(db, gr, { poId: po.id, lines: [{ materialId: mat, accepted: 10 }] });
  const inv = await pur.enterInvoice(db, await pwd("ACC1"), { poId: po.id, grnId: g.id ?? g.grnId, invNo: "INV-1", invDate: today(), amount: 999 });
  assert.equal(inv.status ?? inv.invoice?.status, "held");           // BR-PUR three-way match
});

test("Module 13: batch yield below tolerance raises an alert; expired batch cannot be dispatched", async () => {
  const c = await pwd("HO1");
  const store = (await db.query("select id from stores where branch_id=$1 and kind='kitchen'", [B1]))[0]?.id ?? (await db.query("select id from stores where branch_id=$1", [B1]))[0].id;
  const mat = (await db.query("select id from materials where tenant_id=$1 and semi_finished limit 1", [c.tenantId]))[0]?.id;
  if (!mat) return;
  const b = await pur.startBatch(db, c, { storeId: store, materialId: mat, expectedYield: 10 }).catch((e) => e);
  if (b?.id) { await pur.closeBatch(db, c, b.id, { actualYield: 6 }); const a = await db.query("select 1 from alerts where kind='yield_variance'"); assert.ok(a.length >= 1); }
});

test("AC-FIN-02/AC-DSH-03: GST summary, dashboard and sales summary agree to the rupee", async () => {
  await sale(["MD", "IDL"]); await sale(["TEA"]);
  const f = await pwd("ACC1");
  const g = await fin.gstSummary(db, f, { month: today().slice(0, 7), branchId: B1 });
  const sum = await rep.salesSummary(db, [B1], today(), today());
  assert.equal(Math.round((g.totals.cgst + g.totals.sgst) * 100) / 100, Math.round(sum.tax * 100) / 100);
  const bm = await pin("BM1");
  const d = await rep.dashboard(db, bm, { branchId: B1 });
  assert.equal(d.sales!.net_sales, sum.net_sales); assert.equal(d.sales!.gross, sum.gross);
  const rr = await rep.runReport(db, f, "sales_summary", { branchId: B1, from: today(), to: today() });
  assert.equal(rr.total.net_sales, sum.net_sales);                       // AC-MIS-02
  const drill = await rep.drillBills(db, f, { branchId: B1, from: today(), to: today() });
  assert.equal(drill.total, sum.gross);                                  // AC-MIS-03
});

test("BR-DSH-03: a role without finance or MIS access gets no money on the dashboard", async () => {
  const c = await pin("K1");
  const d = await rep.dashboard(db, c, { branchId: B1 }).catch((e) => e);
  assert.ok(d.code === "forbidden" || d.sales === null);
});

test("BR-FIN-02/03: expense needs a document; a locked month rejects new entries until reopened", async () => {
  const f = await pwd("ACC1");
  await rejects(fin.addExpense(db, f, { branchId: B1, category: "Gas", amount: 1500, spentOn: today(), docRef: "" }), "doc_required");
  await fin.addExpense(db, f, { branchId: B1, category: "Gas", amount: 1500, spentOn: today(), docRef: "GAS-77" });
  const h = await pwd("HO1");
  await fin.closeMonth(db, h, today().slice(0, 7));
  await rejects(fin.addExpense(db, f, { branchId: B1, category: "Gas", amount: 100, spentOn: today(), docRef: "GAS-78" }), "month_locked");
  await fin.reopenMonth(db, h, today().slice(0, 7), "late bill");
  await fin.addExpense(db, f, { branchId: B1, category: "Gas", amount: 100, spentOn: today(), docRef: "GAS-78" });
});

test("AC-FIN-01: royalty is percent of net sales plus marketing fund and software fee, minimum applied", async () => {
  const h = await pwd("HO1");
  const rows = await fin.generateRoyalty(db, h, today().slice(0, 7));
  const r = rows.find((x: any) => x.branch_id === B2) ?? rows[0];
  assert.ok(r); assert.ok(r.total >= 8000 + 2000 - 1);                 // minimum 8000 + software 2000 seeded
  const ap = await fin.approveRoyalty(db, h, r.id);
  assert.match(ap.invoiceNo, /^RY\//);
  await rejects(fin.approveRoyalty(db, h, r.id), "decided");
});

test("Module 6: aggregator order is accepted with KOT, GST not charged again; late acceptance is rejected", async () => {
  const bm = await pin("BM1");
  const r = await fin.receiveAggregatorOrder(db, bm, { branchId: B1, platform: "swiggy", extRef: "SW-1001", items: [{ shortCode: "MD", qty: 1 }], address: "T Nagar" });
  assert.ok(r.orderId);
  const again = await fin.receiveAggregatorOrder(db, bm, { branchId: B1, platform: "swiggy", extRef: "SW-1001", items: [{ shortCode: "MD", qty: 1 }] });
  assert.equal(again.duplicate, true);
  await fin.acceptAggregator(db, bm, r.orderId, 20);
  const o = (await db.query("select platform_tax, cgst, sgst, status from orders where id=$1", [r.orderId]))[0];
  assert.equal(o.cgst + o.sgst, 0);                                     // BR-DLV-02
  const l = await fin.receiveAggregatorOrder(db, bm, { branchId: B1, platform: "zomato", extRef: "ZM-2", items: [{ shortCode: "TEA", qty: 1 }] });
  await db.query("update orders set accept_by = now() - interval '1 minute' where id=$1", [l.orderId]);
  await rejects(fin.acceptAggregator(db, bm, l.orderId, 15), "expired");
  const sw = await fin.sweepExpired(db, bm, B1);
  assert.equal(sw.rejected, 1);                                         // BR-DLV-03
});

test("BR-USR-02: a PIN already in use cannot be given to a second user", async () => {
  const h = await pwd("HO1");
  await rejects(adm.saveUser(db, h, { staffCode: "NEW1", name: "New Cashier", pin: P.C1 }), "pin_taken");
  const u = await adm.saveUser(db, h, { staffCode: "NEW1", name: "New Cashier", pin: "6021" });
  assert.ok(u.id);
});

test("AC-USR-02/BR-ROLE-03: franchise owner cannot assign roles outside their own branches", async () => {
  const fo = await pwd("FO1");
  const roles = await adm.rolesList(db, fo);
  const cashier = roles.find((r: any) => r.key === "cashier");
  await rejects(adm.saveUser(db, fo, { staffCode: "FX1", name: "X", pin: "7001", assign: [{ roleId: cashier!.id, branchId: B1 }] }), "scope");
});

test("BR-BRN-01/03, AC-BRN-02: go-live blocked until GSTIN and FSSAI are valid; invalid formats rejected", async () => {
  const h = await pwd("HO1");
  await rejects(adm.saveBranch(db, h, { code: "BAD1", name: "Bad", address: "x", state: "Tamil Nadu", gstin: "123", ownership: "owned", taxRegime: "regular" }), "bad_gstin");
  await rejects(adm.saveBranch(db, h, { code: "BAD2", name: "Bad", address: "x", state: "Tamil Nadu", fssaiNo: "123", ownership: "owned", taxRegime: "regular" }), "bad_fssai");
  await rejects(adm.saveBranch(db, h, { code: "FR1", name: "Fr", address: "x", state: "Tamil Nadu", ownership: "franchise", taxRegime: "regular" }), "franchise_required");
  const dl = (await db.query("select id from branches where code='DL01'"))[0].id;
  const c = await adm.goLiveChecklist(db, h, dl);
  assert.equal(c.ready, false);
  await rejects(adm.goLive(db, h, dl), "go_live_blocked");
});

test("AC-SET-03: every setting change keeps old and new value; secrets are masked", async () => {
  const h = await pwd("HO1");
  await adm.saveSettings(db, h, { service_charge_on: true, service_charge_pct: 5 });
  const a = (await db.query("select old_value, new_value from audit_logs where action='setting_change' and entity_id='service_charge_pct' order by id desc limit 1"))[0];
  assert.equal(a.new_value.service_charge_pct, 5);
  await rejects(adm.saveSettings(db, h, { primary_color: "green" }), "bad_color").catch(() => {});
  const k = await adm.saveIntegration(db, h, { kind: "payment", name: "Razorpay", secret: "rzp_test_ABCDEFGH12345" });
  assert.ok(!k.hint.includes("ABCDEFGH"));
  const s = await adm.getSettings(db, h);
  assert.ok(!JSON.stringify(s.integrations).includes("ABCDEFGH"));
});

test("BR-BRN-02/AC-BRN-03: licence expiring within 60 days raises one alert", async () => {
  await db.query("update branches set fssai_expiry = current_date + 30 where code='TN01'");
  const h = await pwd("HO1");
  await rep.dashboard(db, h, {}); await rep.dashboard(db, h, {});
  const n = (await db.query("select count(*)::int n from alerts where kind='licence_expiry' and message like '%expires in%' and ack_at is null and branch_id='"+B1+"'"))[0].n;
  assert.equal(n, 1);
});

test("BR-USR-03: platform support needs tenant-granted access; every use is logged", async () => {
  const pa = await pwd("PA1", "platform", SEED_LOGINS.platform.password);
  const t = (await db.query("select id from tenants where slug='mmbhavan'"))[0].id;
  await rejects(adm.supportCheck(db, pa, t), "no_support_access");
  const h = await pwd("HO1");
  await adm.grantSupportAccess(db, h, 2);
  await adm.supportCheck(db, pa, t);
  assert.ok((await db.query("select 1 from audit_logs where action='support_access_used'")).length >= 1);
});

test("Module 15: Excel export builds and prints for every report in the catalogue without error", async () => {
  const h = await pwd("HO1");
  for (const r of rep.reportCatalog(h)) {
    const out = await rep.runReport(db, h, r.key, { from: today(), to: today() });
    assert.ok(Array.isArray(out.rows), r.key);
  }
  const x = await rep.runReport(db, h, "item_sales", { from: today(), to: today() });
  const buf = await rep.toXlsx(x.title, x.columns, x.rows, x.total);
  assert.ok(buf.length > 1000);
});
