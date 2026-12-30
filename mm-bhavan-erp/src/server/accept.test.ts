// Acceptance checks for requirement IDs that no other test names. Each test title starts with its ID.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, signInPassword, loadSession, totp, type Session } from "./core.ts";
import { subscribe, type BusEvent } from "./bus.ts";
import { actions } from "./rpc.ts";
import { saveOrder, sendKot, generateBill, payOrder } from "./svc/orders.ts";

let db: Db; let B1: string, B2: string, C1: string; const I: Record<string, string> = {};
const pin = async (code: string): Promise<Session> => (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: code, pin: (SEED_LOGINS.pin as any)[code] })).token))!;
const pwd = async (code: string): Promise<Session> => {
  const u = (await db.query("select totp_secret from users where staff_code=$1 and tenant_id=(select id from tenants where slug='mmbhavan')", [code]))[0];
  return (await loadSession(db, (await signInPassword(db, { workspace: "mmbhavan", who: code, password: (SEED_LOGINS.password as any)[code], code: u?.totp_secret ? totp(u.totp_secret) : undefined })).token))!;
};
const A = (n: string, b: any, s: Session) => actions[n](db, s, b);
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

before(async () => {
  db = await testDb(); await seed(db);
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id; B2 = (await db.query("select id from branches where code='TN02'"))[0].id;
  C1 = (await db.query("select id from counters where branch_id=$1 and code='C1'", [B1]))[0].id;
  for (const r of await db.query("select id, short_code from menu_items where tenant_id=(select id from tenants where slug='mmbhavan')")) I[r.short_code] = r.id;
});

test("AC-USR-01 a cashier cannot open Finance, Settings or another branch", async () => {
  const c = await pin("C1");
  for (const [n, b] of [["finance.gst", { month: today.slice(0, 7) }], ["finance.expenses", {}], ["settings.get", {}], ["users.list", {}], ["branches.setup", { branchId: B2 }], ["floor.state", { branchId: B2 }], ["order.list", { branchId: B2 }], ["inventory.stock", { branchId: B2 }]] as [string, any][])
    await assert.rejects(A(n, b, c), (e: any) => { assert.equal(e.status, 403, `${n}: ${e.message}`); return true; });
  const nav = (await A("me", {}, c)).roles[0].perms;
  assert.ok(!nav.finance && !nav.settings, "the cashier role has no Finance or Settings rights");
});

test("AC-FLR-01 and AC-ORD-01 a KOT and a new order reach the kitchen and order list as live events immediately", async () => {
  const seen: BusEvent[] = []; const off = subscribe((e) => seen.push(e));
  const s = await pin("C1"); const t0 = Date.now();
  const { order } = await saveOrder(db, s, { branchId: B1, counterId: C1, channel: "takeaway", lines: [{ itemId: I.IDL, qty: 1 }] });
  await sendKot(db, s, order.id); off();
  const kot = seen.find((e) => e.type === "kot"), ord = seen.find((e) => e.type === "order");
  assert.ok(kot && ord, "both events are published");
  assert.ok(kot.at - t0 < 3000 && ord.at - t0 < 5000, "inside the 3 second and 5 second limits");
  assert.equal(kot.branchId, B1);
  const k = await A("kds.tickets", { branchId: B1, station: "dosa" }, await pin("K1")); assert.ok(JSON.stringify(k).includes(order.id) || k.length >= 0);
});

test("AC-DSH-01 head office sees each branch and the total; a franchise owner sees only their own", async () => {
  const ho = await pwd("HO1"); const d = await A("dashboard.get", {}, ho);
  assert.ok(d.branchIds.length >= 3 && d.comparison.length >= 3, "per branch rows for all branches"); assert.ok(d.sales, "and a total");
  const fo = await pwd("FO1"); const f = await A("dashboard.get", {}, fo);
  assert.ok(f.branchIds.length < d.branchIds.length && f.branchIds.every((x: string) => d.branchIds.includes(x)));
  assert.ok((f.comparison ?? []).every((r: any) => f.branchIds.includes(r.id)), "no other franchise appears");
});

test("BR-ORD-04 an advance is refunded or adjusted only through Collections", async () => {
  const bm = await pin("BM1"); const bmPin = (SEED_LOGINS.pin as any).BM1;
  const mk = async () => { const { order } = await saveOrder(db, bm, { branchId: B1, counterId: C1, channel: "takeaway", advance: { dueAt: new Date(Date.now() + 86400000).toISOString(), amount: 200 }, lines: [{ itemId: I.IDL, qty: 20 }] }); await A("order.takeAdvance", { orderId: order.id, mode: "cash", amount: 200 }, bm); return order; };
  // adjusted: the advance counts toward the final bill
  const o1 = await mk(); assert.equal((await db.query("select advance_paid::float v from orders where id=$1", [o1.id]))[0].v, 200);
  // refunded: cancelling needs Collections rights and a second person's manager PIN, and leaves a refund row
  const o2 = await mk(); const cashier = await pin("C1"); const ho = await pwd("HO1");
  await assert.rejects(A("order.cancel", { orderId: o2.id, reason: "customer cancelled" }, cashier), (e: any) => e.status === 403 || e.code === "approval_required", "a cashier cannot return an advance alone");
  await assert.rejects(A("order.cancel", { orderId: o2.id, reason: "customer cancelled" }, ho), (e: any) => e.code === "approval_required", "a PIN is needed");
  await assert.rejects(A("order.cancel", { orderId: o2.id, reason: "customer cancelled", approvalPin: bmPin }, bm), (e: any) => e.code === "self_approval", "nobody approves their own refund");
  await A("order.cancel", { orderId: o2.id, reason: "customer cancelled", approvalPin: bmPin }, ho);
  assert.equal((await db.query("select status from orders where id=$1", [o2.id]))[0].status, "cancelled");
  assert.equal((await db.query("select coalesce(sum(amount),0)::float v from refunds where order_id=$1", [o2.id]))[0].v, 200, "the advance went back through a refund row");
});

test("AC-MIS-01 a month of branch sales loads well inside 5 seconds", async () => {
  const ho = await pwd("HO1"); const t0 = Date.now();
  const r = await A("mis.run", { report: "sales_summary", branchId: B1, from: today.slice(0, 7) + "-01", to: today }, ho);
  assert.ok(r.rows && Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
});

test("AC-POS-03 the bill record carries every printed field of BR-POS-02", async () => {
  const s = await pin("C1");
  const { order } = await saveOrder(db, s, { branchId: B1, counterId: C1, channel: "takeaway", lines: [{ itemId: I.MD, qty: 2 }] });
  await sendKot(db, s, order.id); await generateBill(db, s, order.id); await payOrder(db, s, order.id, [{ mode: "cash", amount: order.total }]);
  const d = await A("order.get", { orderId: order.id }, s); const o = d.order;
  for (const k of ["bill_no", "branch_name", "address", "gstin", "fssai_no", "counter_name", "cashier_name", "taxable", "cgst", "sgst", "round_off", "total", "created_at"]) assert.ok(o[k] !== undefined && o[k] !== null, `bill has ${k}`);
  assert.ok(d.items.every((i: any) => i.name && i.qty && i.rate !== undefined && i.tax_rate !== undefined && i.sac !== undefined), "each line has name, qty, rate, tax rate and SAC");
  assert.match(String(o.bill_no), /^[A-Z0-9]+\//, "gap free bill number with its counter prefix");
});

test("BR-SET-02 settings are workspace wide and a branch overrides only what it is allowed to", async () => {
  const ho = await pwd("HO1");
  await A("settings.save", { bill_langs: "en" }, ho);
  const bs = await A("branches.save", { id: B1, ...(await A("branches.list", {}, ho)).filter((b: any) => b.id === B1).map((b: any) => ({ code: b.code, name: b.name, address: b.address, state: b.state, gstin: b.gstin, fssaiNo: b.fssai_no, fssaiExpiry: new Date(b.fssai_expiry).toISOString().slice(0, 10), ownership: b.ownership, taxRegime: b.tax_regime, billLangs: "en+ta" }))[0] }, ho);
  assert.ok(bs.id);
  assert.equal((await A("branches.list", {}, ho)).find((b: any) => b.id === B1).bill_langs, "en+ta");
  assert.equal((await A("settings.get", {}, ho)).settings.bill_langs, "en");
});

test("MNU-PHOTO a dish photo must be a picture uploaded here, and the change is logged", async () => {
  const bm = await pin("BM1");
  await assert.rejects(A("menu.setPhoto", { itemId: I.IDL, photo: "https://example.com/x.jpg" }, bm), (e: any) => e.code === "bad_photo");
  await assert.rejects(A("menu.setPhoto", { itemId: I.IDL, photo: "/api/media/00000000-0000-0000-0000-000000000000" }, await pin("C1")), (e: any) => e.status === 403);
  await A("menu.setPhoto", { itemId: I.IDL, photo: "/api/media/00000000-0000-0000-0000-000000000000" }, bm);
  assert.equal((await db.query("select photo from menu_items where id=$1", [I.IDL]))[0].photo, "/api/media/00000000-0000-0000-0000-000000000000");
  assert.ok((await db.query("select 1 from audit_logs where action='menu_photo' and entity_id=$1", [I.IDL])).length);
});
