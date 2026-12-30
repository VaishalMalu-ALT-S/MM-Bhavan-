// Floor layout editor: moving, adding, editing and removing tables and areas.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, loadSession, type Session } from "./core.ts";
import * as layout from "./svc/layout.ts";
import * as seating from "./svc/seating.ts";
import { runs, type Tbl } from "../lib/seating.ts";

let db: Db; let B1: string, AC: string, s: Session, cashier: Session;
const rejects = async (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => { assert.equal(e.code, code, e.message); return true; });
const tomorrow = (hhmm: string) => new Date(`${new Date(Date.now() + 29.5 * 3600e3).toISOString().slice(0, 10)}T${hhmm}:00+05:30`).toISOString();
const login = async (code: string) => (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: code, pin: (SEED_LOGINS.pin as any)[code] })).token))!;

before(async () => {
  db = await testDb(); await seed(db);
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id;
  AC = (await db.query("select id from floor_areas where branch_id=$1 order by sort limit 1", [B1]))[0].id;
  s = await login("BM1"); cashier = await login("C1");
  await db.query("insert into floor_rules(branch_id,tenant_id,open_hour,close_hour) values($1,(select tenant_id from branches where id=$1),0,24)", [B1]);
});

test("joining by position: only tables side by side in one row can be pushed together", () => {
  const mk = (n: string, x: number, y: number): Tbl => ({ id: n, name: n, area_id: "a", seats: 4, joinable: true, x, y, placed: true });
  const set = [mk("A", 40, 60), mk("B", 200, 60), mk("C", 900, 60), mk("D", 40, 260)];
  const pairs = runs(set, 2).filter((r) => r.length === 2).map((r) => r.map((t) => t.name).join("+"));
  assert.deepEqual(pairs, ["A+B"], "far apart or on another row means no join");
  const named = [mk("T1", 0, 0), mk("T2", 0, 0)].map((t) => ({ ...t, placed: false }));
  assert.equal(runs(named, 2).filter((r) => r.length === 2).length, 1, "tables nobody has placed still join by name order");
});

test("only a manager can change the layout", async () => {
  await assert.rejects(layout.addTable(db, cashier, { branchId: B1, areaId: AC, name: "Z9", seats: 2 }), /cannot change floor/);
  await assert.rejects(layout.saveLayout(db, cashier, { branchId: B1, positions: [{ id: "x", x: 1, y: 1 }] }), /cannot change floor/);
});

test("add, move and edit a table; bad input and duplicates are refused", async () => {
  const t = await layout.addTable(db, s, { branchId: B1, areaId: AC, name: "Bar1", seats: 2, x: 43, y: 66 });
  assert.equal(t.x, 40); assert.equal(t.y, 70); assert.equal(t.placed, true);
  await rejects(layout.addTable(db, s, { branchId: B1, areaId: AC, name: "bar1", seats: 2 }), "dup_name");
  await rejects(layout.addTable(db, s, { branchId: B1, areaId: AC, name: "Z", seats: 0 }), "seats");
  await rejects(layout.addTable(db, s, { branchId: B1, areaId: AC, name: "", seats: 2 }), "name");
  const r = await layout.saveLayout(db, s, { branchId: B1, positions: [{ id: t.id, x: 5000, y: -20 }] });
  assert.equal(r.saved, 1);
  const moved = (await db.query("select x,y from dining_tables where id=$1", [t.id]))[0]; assert.ok(moved.x <= 850 && moved.y === 0, "kept inside the floor");
  await rejects(layout.saveLayout(db, s, { branchId: B1, positions: [{ id: "00000000-0000-0000-0000-000000000000", x: 1, y: 1 }] }), "not_found");
  const e = await layout.updateTable(db, s, { id: t.id, name: "Bar one", seats: 3, joinable: false }); assert.equal(e.name, "Bar one"); assert.equal(e.seats, 3);
  await rejects(layout.updateTable(db, s, { id: t.id, name: "T1" }), "dup_name");
});

test("a table in use or booked cannot change seats, move area or be removed", async () => {
  const a = await layout.addTable(db, s, { branchId: B1, areaId: AC, name: "Z1", seats: 4 });
  await seating.seat(db, s, { branchId: B1, guests: 3, tableIds: [a.id] });
  await rejects(layout.updateTable(db, s, { id: a.id, seats: 6 }), "table_busy");
  await rejects(layout.deleteTable(db, s, a.id), "table_busy");
  await db.query("update dining_tables set status='free', covers=null, seated_at=null where id=$1", [a.id]);
  const b = await layout.addTable(db, s, { branchId: B1, areaId: AC, name: "Z2", seats: 4 });
  const rs = await seating.reserve(db, s, { branchId: B1, tableIds: [b.id], name: "Anand", guests: 2, at: tomorrow("13:00") });
  await rejects(layout.deleteTable(db, s, b.id), "table_busy");
  await seating.cancelReservation(db, s, rs.id);
  await rejects(layout.deleteTable(db, s, b.id), "has_history");   // the cancelled booking is history
  const c = await layout.addTable(db, s, { branchId: B1, areaId: AC, name: "Z3", seats: 2 });
  assert.deepEqual(await layout.deleteTable(db, s, c.id), { ok: true });
});

test("areas: add, rename, height rules, and removing only when empty", async () => {
  const a = await layout.addArea(db, s, { branchId: B1, name: "Terrace", height: 300 });
  await rejects(layout.addArea(db, s, { branchId: B1, name: "terrace" }), "dup_name");
  await rejects(layout.addArea(db, s, { branchId: B1, name: "Tiny", height: 50 }), "height");
  const t = await layout.addTable(db, s, { branchId: B1, areaId: a.id, name: "R1", seats: 4, x: 40, y: 200 });
  await rejects(layout.updateArea(db, s, { id: a.id, height: 300 }), "height");   // table at y=200 needs 350
  assert.equal((await layout.updateArea(db, s, { id: a.id, name: "Rooftop", height: 400 })).name, "Rooftop");
  await rejects(layout.deleteArea(db, s, a.id), "area_not_empty");
  await layout.deleteTable(db, s, t.id);
  assert.deepEqual(await layout.deleteArea(db, s, a.id), { ok: true });
});
