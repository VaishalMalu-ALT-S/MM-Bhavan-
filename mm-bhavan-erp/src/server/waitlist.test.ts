// Walk-in waiting list: queue order, estimates, held tables, expiry (BR-FLR-*).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, loadSession, type Session } from "./core.ts";
import * as seating from "./svc/seating.ts";
import * as wait from "./svc/waitlist.ts";

let db: Db; let B1: string, tenant: string, s: Session; const T: Record<string, string> = {};
const rejects = async (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => { assert.equal(e.code, code, e.message); return true; });
const list = () => wait.list(db, s, B1);
const reset = async () => { await db.query("delete from waitlist"); await db.query("delete from reservations"); await db.query("update dining_tables set status='free', covers=null, seated_at=null, merged_into=null"); };
const fillHouse = async (minutes: number) => { const ids = (await db.query("select id from dining_tables where branch_id=$1", [B1])).map((t: any) => t.id);
  await db.query("insert into reservations(tenant_id,branch_id,table_id,table_ids,name,guests,at,duration_min) values($1,$2,$3,$4::jsonb,'Full house',40,now() - interval '1 minute',$5)", [tenant, B1, ids[0], JSON.stringify(ids), minutes]); };

before(async () => {
  db = await testDb(); await seed(db);
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id; tenant = (await db.query("select tenant_id from branches where id=$1", [B1]))[0].tenant_id;
  for (const t of await db.query("select id, name from dining_tables where branch_id=$1", [B1])) T[t.name] = t.id;
  s = (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: "BM1", pin: (SEED_LOGINS.pin as any).BM1 })).token))!;
});

test("tokens count up each day; bad input, big parties and repeat numbers are refused", async () => {
  await reset();
  const a = await wait.join(db, s, { branchId: B1, name: "Anand", phone: "9876500001", guests: 2 });
  const b = await wait.join(db, s, { branchId: B1, name: "Bala", guests: 4 });
  assert.equal(a.no, 1); assert.equal(b.no, 2); assert.equal(b.pos, 2);
  await rejects(wait.join(db, s, { branchId: B1, name: "Again", phone: "9876500001", guests: 2 }), "duplicate");
  await rejects(wait.join(db, s, { branchId: B1, name: "", guests: 2 }), "name");
  await rejects(wait.join(db, s, { branchId: B1, name: "X", phone: "123", guests: 2 }), "phone");
  await rejects(wait.join(db, s, { branchId: B1, name: "Big", guests: 50 }), "party_too_big");
  await rejects(wait.join(db, s, { branchId: B1, name: "Zero", guests: 0 }), "guests");
});

test("with tables free, each guest in the queue plans around the one before", async () => {
  const l = await list(); assert.equal(l.entries.length, 2);
  assert.ok(l.entries.every((e: any) => e.ready && e.wait_min === 0));
  assert.notDeepEqual(l.entries[0].table_ids, l.entries[1].table_ids, "two guests are never planned onto the same table");
});

test("a full house gives honest waits that grow down the queue", async () => {
  await reset(); await fillHouse(30);
  const a = await wait.join(db, s, { branchId: B1, name: "First", guests: 2 }); const b = await wait.join(db, s, { branchId: B1, name: "Second", guests: 2 });
  assert.equal(a.ready, false); assert.ok(a.wait_min! >= 25 && a.wait_min! <= 50, `wait ${a.wait_min}`);
  assert.ok(b.wait_min! >= a.wait_min!, "the second guest never waits less than the first for the same size");
  await rejects(wait.notify(db, s, a.id), "none_free");
});

test("calling a guest holds their table; seating them uses it; walk-ins cannot take it", async () => {
  await reset();
  const a = await wait.join(db, s, { branchId: B1, name: "Ravi", guests: 2 });
  const n = await wait.notify(db, s, a.id); assert.ok(n.tables.length >= 1);
  await rejects(wait.notify(db, s, a.id), "bad_wait");
  const walkin = await seating.suggest(db, s, { branchId: B1, guests: 2 });
  assert.ok(walkin.options.every((o: any) => !o.names.some((x: string) => n.tables.includes(x))), "a held table is not offered to someone else");
  const l = await list(); assert.equal(l.entries[0].status, "notified"); assert.ok(l.entries[0].hold_until);
  const r = await wait.list(db, s, B1);
  assert.equal(r.entries.length, 1);
  const seated = await seating.seat(db, s, { branchId: B1, waitId: a.id });
  assert.deepEqual(seated.names, n.tables);
  assert.equal((await db.query("select status from waitlist where id=$1", [a.id]))[0].status, "seated");
  assert.equal((await list()).entries.length, 0);
  await rejects(seating.seat(db, s, { branchId: B1, waitId: a.id }), "bad_wait");
});

test("a called guest who does not come is released after the hold time", async () => {
  await reset();
  const a = await wait.join(db, s, { branchId: B1, name: "Late", guests: 2 }); await wait.notify(db, s, a.id);
  await db.query("update waitlist set notified_at = now() - interval '40 minutes' where id=$1", [a.id]);
  const l = await list(); assert.equal(l.entries.length, 0);
  assert.equal((await db.query("select status from waitlist where id=$1", [a.id]))[0].status, "no_show");
  assert.equal((await list()).stats.leftToday, 1);
});

test("guests can leave the queue; finished entries cannot be changed", async () => {
  await reset();
  const a = await wait.join(db, s, { branchId: B1, name: "Quit", guests: 3 });
  await wait.leave(db, s, a.id); await rejects(wait.leave(db, s, a.id), "bad_wait"); await rejects(wait.notify(db, s, a.id), "bad_wait");
  await assert.rejects(wait.leave(db, s, "00000000-0000-0000-0000-000000000000"), /not found/i);
});
