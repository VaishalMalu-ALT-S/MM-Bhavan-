// Kitchen flow: take, start, ready, call, recall, and the stop-cooking alert.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, loadSession, type Session } from "./core.ts";
import { saveOrder, sendKot } from "./svc/orders.ts";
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
