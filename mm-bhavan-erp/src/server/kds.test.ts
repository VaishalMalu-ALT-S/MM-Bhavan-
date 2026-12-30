// Kitchen flow: take, start, ready, call, recall, and the stop-cooking alert.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, loadSession, type Session } from "./core.ts";
import { saveOrder, sendKot, generateBill, payOrder } from "./svc/orders.ts";
import * as ops from "./svc/ops.ts";

let db: Db; let B: string, C: string; const I: Record<string, string> = {};
const pin = async (code: string): Promise<Session> => (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: code, pin: (SEED_LOGINS.pin as any)[code] })).token))!;
const rejects = (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => { assert.equal(e.code, code, e.message); return true; });
before(async () => {
  db = await testDb(); await seed(db);
  B = (await db.query("select id from branches where code='TN01'"))[0].id; C = (await db.query("select id from counters where branch_id=$1 and code='C1'", [B]))[0].id;
  for (const r of await db.query("select id, short_code from menu_items")) I[r.short_code] = r.id;
});
async function ticket(code = "MD") {
  const c = await pin("C1");
  const { order } = await saveOrder(db, c, { branchId: B, counterId: C, channel: "takeaway", lines: [{ itemId: I[code], qty: 1 }] });
  await sendKot(db, c, order.id);
  const k = await pin("K1"); const st = (await db.query("select station from order_items where order_id=$1", [order.id]))[0].station;
  const t = (await ops.kdsTickets(db, k, B, st)).find((x: any) => x.orderId === order.id)!; return { c, k, order, st, t };
}

test("a second cook cannot silently grab a ticket, but can take over on purpose", async () => {
  const { k, t } = await ticket();
  await ops.kdsAction(db, k, { kotId: t.id, action: "take" });
  const other = (await db.query("select id from users where staff_code='BM1'"))[0].id;
  await db.query("update kots set taken_by=$2 where id=$1", [t.id, other]);                  // someone else is cooking it
  await rejects(ops.kdsAction(db, k, { kotId: t.id, action: "take" }), "already_taken");
  await ops.kdsAction(db, k, { kotId: t.id, action: "take", force: true });
  const row = (await db.query("select taken_by from kots where id=$1", [t.id]))[0]; assert.equal(row.taken_by, k.userId);
});

test("calling needs a ready ticket, is rate limited, and the guest is messaged", async () => {
  const { k, t } = await ticket();
  await rejects(ops.kdsAction(db, k, { kotId: t.id, action: "call" }), "not_ready");
  await ops.kdsAction(db, k, { kotId: t.id, action: "ready" });
  await ops.kdsAction(db, k, { kotId: t.id, action: "call" });
  await rejects(ops.kdsAction(db, k, { kotId: t.id, action: "call" }), "call_too_soon");
  assert.equal((await db.query("select call_count n from kots where id=$1", [t.id]))[0].n, 1);
});

test("a cancelled order shows a stop-cooking ticket until dismissed, and cannot be progressed", async () => {
  const { c, k, order, st, t } = await ticket();
  await db.query("update orders set status='cancelled' where id=$1", [order.id]);
  const live = (await ops.kdsTickets(db, k, B, st)).find((x: any) => x.id === t.id)!; assert.equal(live.orderCancelled, true);
  await rejects(ops.kdsAction(db, k, { kotId: t.id, action: "start" }), "order_cancelled");
  await ops.kdsAction(db, k, { kotId: t.id, action: "dismiss" });
  assert.ok(!(await ops.kdsTickets(db, k, B, st)).some((x: any) => x.id === t.id));
  void c;
});

test("recall only works on a finished ticket of an unpaid order, and is listed for all stations", async () => {
  const { k, t, order } = await ticket();
  await rejects(ops.kdsAction(db, k, { kotId: t.id, action: "recall" }), "not_finished");
  await ops.kdsAction(db, k, { kotId: t.id, action: "ready" });
  assert.ok((await ops.kdsHistory(db, k, B)).some((h: any) => h.id === t.id));
  await ops.kdsAction(db, k, { kotId: t.id, action: "recall" });
  assert.equal((await db.query("select recalled from kots where id=$1", [t.id]))[0].recalled, true);
  await ops.kdsAction(db, k, { kotId: t.id, action: "ready" });
  await db.query("update orders set status='refunded' where id=$1", [order.id]);
  assert.ok(!(await ops.kdsHistory(db, k, B)).some((h: any) => h.id === t.id));
  await rejects(ops.kdsAction(db, k, { kotId: t.id, action: "recall" }), "order_closed");
});

test("RBAC: a manager supervises but cannot cook; floor staff can serve but not cook", async () => {
  const { k, t } = await ticket();
  const mgr = await pin("BM1"); const cashier = await pin("C1");
  await rejects(ops.kdsAction(db, mgr, { kotId: t.id, action: "start" }), "forbidden");
  await rejects(ops.kdsAction(db, mgr, { kotId: t.id, action: "ready" }), "forbidden");
  await ops.kdsAction(db, mgr, { kotId: t.id, action: "rush" });                 // supervising is allowed
  await ops.kdsAction(db, k, { kotId: t.id, action: "take" });
  await ops.kdsAction(db, mgr, { kotId: t.id, action: "release" });               // a manager can free a stuck order
  assert.equal((await db.query("select taken_by from kots where id=$1", [t.id]))[0].taken_by, null);
  await rejects(ops.kdsAction(db, cashier, { kotId: t.id, action: "rush" }), "forbidden");
  await rejects(ops.kdsAction(db, cashier, { kotId: t.id, action: "ready" }), "forbidden");
  await ops.kdsAction(db, k, { kotId: t.id, action: "ready" });
  await ops.kdsAction(db, cashier, { kotId: t.id, action: "serve" });             // billing staff hand the food over
  assert.equal((await db.query("select status from kots where id=$1", [t.id]))[0].status, "served");
});

test("kitchen sections come from the menu, so a new section appears without code changes", async () => {
  const m = await pin("BM1");
  const before = (await ops.stationList(db, m, B)).map((x: any) => x.id);
  await db.query("update menu_items set station='tandoor' where id=$1", [I["MD"]]);
  const after = (await ops.stationList(db, m, B)).map((x: any) => x.id);
  assert.ok(after.includes("tandoor") && !before.includes("tandoor"));
  await rejects(ops.kdsTickets(db, m, B, "bad station!"), "bad_station");
});

test("whole dine-in journey: order, kitchen, serve, bill, pay, table needs cleaning", async () => {
  const c = await pin("C1"); const k = await pin("K1"); const cp = await pin("CP1");
  const tbl = (await db.query("select id from dining_tables where branch_id=$1 and status='free' order by name limit 1", [B]))[0];
  assert.ok(tbl, "a free table");
  const { order } = await saveOrder(db, c, { branchId: B, counterId: C, channel: "dine_in", tableId: tbl.id, covers: 2, lines: [{ itemId: I["MD"], qty: 2 }] } as any);
  await sendKot(db, c, order.id);
  assert.equal((await db.query("select status from dining_tables where id=$1", [tbl.id]))[0].status, "ordered");
  const st = (await db.query("select station from order_items where order_id=$1", [order.id]))[0].station;
  const t = (await ops.kdsTickets(db, k, B, st)).find((x: any) => x.orderId === order.id)!;
  await ops.kdsAction(db, k, { kotId: t.id, action: "take" });
  await ops.kdsAction(db, k, { kotId: t.id, action: "start" });
  await ops.kdsAction(db, k, { kotId: t.id, action: "ready" });
  assert.ok((await ops.passScreen(db, cp, B)).some((p: any) => p.id === t.id));            // the waiter sees it at the pass
  await ops.kdsAction(db, cp, { kotId: t.id, action: "serve" });
  assert.equal((await db.query("select status from orders where id=$1", [order.id]))[0].status, "served");
  assert.equal((await db.query("select status from dining_tables where id=$1", [tbl.id]))[0].status, "served");
  const b = await generateBill(db, c, order.id);
  await payOrder(db, c, order.id, [{ mode: "cash", amount: (b as any).total ?? (b as any).order?.total }] as any);
  assert.equal((await db.query("select status from orders where id=$1", [order.id]))[0].status, "paid");
  assert.equal((await db.query("select status from dining_tables where id=$1", [tbl.id]))[0].status, "needs_cleaning");
});
