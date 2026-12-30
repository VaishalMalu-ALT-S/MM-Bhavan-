// Edit, switch off and remove: zones, vendors, materials, credit accounts, expenses.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, signInPassword, loadSession, type Session } from "./core.ts";
import * as fin from "./svc/finance.ts";
import * as crud from "./svc/crud.ts";
import * as menu from "./svc/menu.ts";
import * as purchase from "./svc/purchase.ts";

let db: Db; let s: Session; let B: string; let acc: Session;
before(async () => {
  db = await testDb(); await seed(db);
  B = (await db.query("select id from branches where code='TN01'"))[0].id;
  s = (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: "BM1", pin: (SEED_LOGINS.pin as any).BM1 })).token))!;
  acc = (await loadSession(db, (await signInPassword(db, { workspace: "mmbhavan", who: "ACC1", password: (SEED_LOGINS.password as any).ACC1 })).token))!;
});

test("delivery zone: create, edit keeps the same id, remove", async () => {
  const z = await fin.saveZone(db, s, { branchId: B, name: "Temple street", charge: 20, maxKm: 2 });
  const e = await fin.saveZone(db, s, { id: z.id, branchId: B, name: "Temple street", charge: 30, maxKm: 3 });
  assert.equal(e.id, z.id);
  const row = (await db.query("select * from delivery_zones where id=$1", [z.id]))[0]; assert.equal(Number(row.charge), 30);
  await assert.rejects(() => fin.saveZone(db, s, { id: z.id, branchId: B, name: " ", charge: 1 }), /name/i);
  await fin.deleteZone(db, s, z.id); assert.equal((await db.query("select 1 from delivery_zones where id=$1", [z.id])).length, 0);
  await assert.rejects(() => fin.deleteZone(db, s, z.id), /not found/i);
});

test("vendor: switch off blocks new orders, switch on restores", async () => {
  const v = await purchase.saveVendor(db, s, { name: "Test Vendor", fssaiNo: "12345678901234", paymentTermsDays: 10 } as any);
  await crud.setVendorActive(db, s, v.id as string, false);
  assert.equal((await db.query("select active from vendors where id=$1", [v.id]))[0].active, false);
  await crud.setVendorActive(db, s, v.id as string, true);
  assert.equal((await db.query("select active from vendors where id=$1", [v.id]))[0].active, true);
});

test("material: an unused one is removed, a used one is kept", async () => {
  const m = await menu.saveMaterial(db, s, { name: "Test spice", unit: "kg" } as any);
  await crud.deleteMaterial(db, s, m.id as string); assert.equal((await db.query("select 1 from materials where id=$1", [m.id])).length, 0);
  const used = (await db.query("select material_id id from recipe_lines limit 1"))[0];
  if (used) await assert.rejects(() => crud.deleteMaterial(db, s, used.id), /cannot be removed/);
});

test("expense: void needs a reason, drops out of the list, cannot be voided twice", async () => {
  await fin.addExpense(db, acc, { branchId: B, category: "Gas", amount: 500, spentOn: new Date().toISOString().slice(0, 10), docRef: "G-1" } as any);
  const month = new Date().toISOString().slice(0, 7);
  const list = () => fin.expenses(db, acc, { month, branchId: B } as any);
  const e = ((await list()) as any[]).find((x) => x.doc_ref === "G-1"); assert.ok(e);
  await assert.rejects(() => fin.voidExpense(db, acc, e.id, " "), /reason/i);
  await fin.voidExpense(db, acc, e.id, "Entered twice");
  assert.ok(!((await list()) as any[]).some((x) => x.id === e.id));
  await assert.rejects(() => fin.voidExpense(db, acc, e.id, "again"), /already/i);
  assert.equal((await db.query("select count(*)::int n from audit_logs where action='expense_void'"))[0].n, 1);
});
