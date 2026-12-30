// Seating rules: party size, joined tables, booking buffers, automatic timing (BR-FLR-*).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, loadSession, type Session } from "./core.ts";
import * as seating from "./svc/seating.ts";
import * as ops from "./svc/ops.ts";
import { capacityOf, durationFor, DEFAULT_RULES, clashes, isMinimalJoin } from "../lib/seating.ts";

let db: Db; let B1: string, s: Session; const T: Record<string, string> = {};
const rejects = async (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => { assert.equal(e.code, code, e.message); return true; });
const tomorrow = (hhmm: string) => new Date(`${new Date(Date.now() + 29.5 * 3600e3).toISOString().slice(0, 10)}T${hhmm}:00+05:30`).toISOString();
const sug = (guests: number, at?: string) => seating.suggest(db, s, { branchId: B1, guests, at });
const status = async (name: string) => (await db.query("select status, merged_into, covers from dining_tables where id=$1", [T[name]]))[0];

before(async () => {
  db = await testDb(); await seed(db);
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id;
  for (const t of await db.query("select id, name from dining_tables where branch_id=$1", [B1])) T[t.name] = t.id;
  s = (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: "BM1", pin: (SEED_LOGINS.pin as any).BM1 })).token))!;
  await seating.setRules(db, s, B1, { open_hour: 0, close_hour: 24 });
});

test("seating maths: joining loses two chairs per join, buffers and stay times", () => {
  assert.equal(capacityOf([4]), 4); assert.equal(capacityOf([4, 4]), 6); assert.equal(capacityOf([4, 6, 4]), 10);
  assert.equal(durationFor(DEFAULT_RULES, 1), 45); assert.equal(durationFor(DEFAULT_RULES, 4), 60); assert.equal(durationFor(DEFAULT_RULES, 9), 100);
  const a = { start: 0, end: 3600e3 };
  assert.equal(clashes(a, { start: 3600e3 + 10 * 60e3, end: 7200e3 }, 15), true);
  assert.equal(clashes(a, { start: 3600e3 + 15 * 60e3, end: 7200e3 }, 15), false);
  const mk = (n: string, seats: number) => ({ id: n, name: n, area_id: "a", seats, joinable: true });
  assert.equal(isMinimalJoin([mk("a", 4), mk("b", 6)], 7), true); assert.equal(isMinimalJoin([mk("a", 4), mk("b", 6)], 4), false);
});

test("one guest gets a small table, not a six seater; five guests get the six seater; seven need a join", async () => {
  const one = await sug(1); assert.equal(one.options[0].capacity, 4); assert.ok(!one.options[0].names.some((n: string) => ["T3", "T6", "N3", "N6"].includes(n)));
  const five = await sug(5); assert.equal(five.options[0].names.length, 1); assert.equal(five.options[0].capacity, 6);
  const seven = await sug(7); assert.equal(seven.options[0].names.length, 2); assert.ok(seven.options[0].capacity >= 7); assert.match(seven.options[0].text, /^Join /);
  await rejects(sug(50), "party_too_big"); await rejects(sug(0), "guests");
});

test("seat a joined party: all tables follow the main table and free together", async () => {
  const o = (await sug(7)).options[0];
  const r = await seating.seat(db, s, { branchId: B1, guests: 7, tableIds: o.tableIds });
  assert.equal(r.names.length, 2);
  const [main, ...kids] = r.names; assert.equal((await status(main)).status, "seated"); assert.equal((await status(main)).covers, 7);
  for (const k of kids) { const x = await status(k); assert.equal(x.status, "seated"); assert.equal(x.merged_into, T[main]); }
  await rejects(ops.setTableStatus(db, s, T[kids[0]], "ordered"), "joined");
  await rejects(seating.seat(db, s, { branchId: B1, guests: 2, tableIds: [T[kids[0]]] }), "table_busy");
  await ops.setTableStatus(db, s, T[main], "free");
  for (const n of r.names) { const x = await status(n); assert.equal(x.status, "free"); assert.equal(x.merged_into, null); }
  assert.ok(Number((await db.query("select count(*)::int n from table_log where table_id=$1", [T[main]]))[0].n) >= 2, "every status change is logged by itself");
});

test("bad seating is refused: too small, tables not next to each other, same table twice", async () => {
  await rejects(seating.seat(db, s, { branchId: B1, guests: 6, tableIds: [T["T1"]] }), "too_small");
  await rejects(seating.seat(db, s, { branchId: B1, guests: 6, tableIds: [T["T1"], T["T5"]] }), "bad_join");
  await rejects(seating.seat(db, s, { branchId: B1, guests: 2, tableIds: [T["T1"], T["N1"]] }), "bad_join");
  await rejects(seating.seat(db, s, { branchId: B1, guests: 2, tableIds: [] }), "no_table");
});

test("bookings keep a buffer between two parties and fill automatically", async () => {
  const a = await seating.reserve(db, s, { branchId: B1, tableIds: [T["T1"]], name: "Anand", phone: "9876500011", guests: 4, at: tomorrow("12:00") });
  assert.deepEqual(a.tables, ["T1"]);
  await rejects(seating.reserve(db, s, { branchId: B1, tableIds: [T["T1"]], name: "Bala", guests: 2, at: tomorrow("13:10") }), "table_held");   // 12:00 + 60 min + 15 min buffer = 13:15
  const ok = await seating.reserve(db, s, { branchId: B1, tableIds: [T["T1"]], name: "Bala", guests: 2, at: tomorrow("13:15") }); assert.ok(ok.id);
  await rejects(seating.reserve(db, s, { branchId: B1, name: "Anand again", phone: "9876500011", guests: 2, at: tomorrow("12:30") }), "duplicate");
  const auto = await seating.reserve(db, s, { branchId: B1, name: "Chitra", guests: 2, at: tomorrow("12:00") });
  assert.ok(auto.tables.length === 1 && auto.tables[0] !== "T1", "an auto choice avoids the booked table");
  await rejects(seating.reserve(db, s, { branchId: B1, name: "Big", guests: 50, at: tomorrow("12:00") }), "party_too_big");
  await rejects(seating.reserve(db, s, { branchId: B1, name: "Old", guests: 2, at: new Date(Date.now() - 3600e3).toISOString() }), "past");
  await rejects(seating.reserve(db, s, { branchId: B1, name: "Far", guests: 2, at: new Date(Date.now() + 90 * 86400e3).toISOString() }), "too_far");
  const sl = await seating.slots(db, s, { branchId: B1, guests: 2, date: tomorrow("12:00").slice(0, 10) });
  assert.ok(sl.slots.length > 10 && sl.slots.some((x: any) => x.ok));
});

test("a full house says when the next table is free", async () => {
  const at = tomorrow("19:00");
  const ids = (await db.query("select id from dining_tables where branch_id=$1", [B1])).map((t: any) => t.id);
  await db.query("insert into reservations(tenant_id,branch_id,table_id,table_ids,name,guests,at,duration_min) values((select tenant_id from branches where id=$1),$1,$2,$3::jsonb,'Wedding',40,$4,200)", [B1, ids[0], JSON.stringify(ids), at]);
  await rejects(seating.reserve(db, s, { branchId: B1, name: "Late", guests: 2, at: tomorrow("19:30") }), "full");
  const q = await sug(2, at); assert.equal(q.options.length, 0); assert.ok(q.nextFree && /next|earliest/i.test(q.message ?? ""));
  await db.query("delete from reservations where name='Wedding'");
});

test("late guests are released, paid tables turn to cleaning, booked-soon tables are protected", async () => {
  const tenant = (await db.query("select tenant_id from branches where id=$1", [B1]))[0].tenant_id;
  const late = (await db.query("insert into reservations(tenant_id,branch_id,table_id,table_ids,name,guests,at,duration_min) values($1,$2,$3,$4::jsonb,'Late guest',2,now() - interval '30 minutes',45) returning id", [tenant, B1, T["T7"], JSON.stringify([T["T7"]])]))[0].id;
  await db.query("update dining_tables set status='paid' where id=$1", [T["T8"]]);
  await db.query("update table_log set at = now() - interval '10 minutes' where table_id=$1", [T["T8"]]);
  await ops.floorState(db, s, B1);
  assert.equal((await db.query("select status from reservations where id=$1", [late]))[0].status, "no_show");
  assert.equal((await status("T8")).status, "needs_cleaning");
  const back = await seating.seat(db, s, { branchId: B1, reservationId: late }); assert.deepEqual(back.names, ["T7"]);   // a late guest can still be seated
  assert.equal((await db.query("select status from reservations where id=$1", [late]))[0].status, "seated");
  await db.query("insert into reservations(tenant_id,branch_id,table_id,table_ids,name,guests,at,duration_min) values($1,$2,$3,$4::jsonb,'Soon',4,now() + interval '20 minutes',60)", [tenant, B1, T["T5"], JSON.stringify([T["T5"]])]);
  await rejects(seating.seat(db, s, { branchId: B1, guests: 4, tableIds: [T["T5"]] }), "booked_soon");
  const f = await ops.floorState(db, s, B1); const t5 = f.tables.find((t: any) => t.name === "T5"); assert.ok(t5.free_for_min != null && t5.free_for_min <= 6, "the screen shows how long a free table can be used");
  const sug2 = await sug(4); assert.ok(!sug2.options[0].names.includes("T5"), "a booked-soon table is not offered to walk-ins");
});
