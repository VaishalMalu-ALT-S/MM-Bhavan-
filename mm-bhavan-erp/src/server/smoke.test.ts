// Calls every read action each page makes, with the same parameters the page sends, for each role that can open that page.
// A failure here means a page would show an error on load: bad SQL, wrong column, or a permission that does not match the nav.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, signInPassword, loadSession, totp, type Session } from "./core.ts";
import { actions } from "./rpc.ts";

let db: Db; let B1: string; let S1: string;
const pin = async (code: string): Promise<Session> => (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: code, pin: (SEED_LOGINS.pin as any)[code] })).token))!;
const pwd = async (code: string): Promise<Session> => {
  const u = (await db.query("select totp_secret from users where staff_code=$1 and tenant_id=(select id from tenants where slug='mmbhavan')", [code]))[0];
  return (await loadSession(db, (await signInPassword(db, { workspace: "mmbhavan", who: code, password: (SEED_LOGINS.password as any)[code], code: u?.totp_secret ? totp(u.totp_secret) : undefined })).token))!;
};
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const month = today.slice(0, 7);

before(async () => { db = await testDb(); await seed(db); B1 = (await db.query("select id from branches where code='TN01'"))[0].id; S1 = (await db.query("select id from stores where branch_id=$1 and kind='main'", [B1]))[0].id; });

const reads = (): [string, any][] => [
  ["me", {}], ["alerts.count", {}], ["pos.catalog", { branchId: B1 }], ["floor.state", { branchId: B1 }], ["order.list", { branchId: B1 }], ["shift.current", { branchId: B1 }], ["shift.history", { branchId: B1 }], ["shift.dayStatus", { branchId: B1 }], ["kds.tickets", { branchId: B1 }],
  ["customer.list", {}], ["customer.marketing", {}], ["customer.reports", {}],
  ["collections.register", { branchId: B1, from: today, to: today }], ["collections.credit", {}], ["collections.refunds", { branchId: B1 }], ["collections.deposits", {}], ["collections.payouts", {}], ["collections.settlements", {}],
  ["menu.list", { branchId: B1 }], ["menu.categories", {}], ["menu.priceLists", {}], ["menu.reports", { branchId: B1 }],
  ["inventory.stores", { branchId: B1 }], ["inventory.materials", {}], ["inventory.stock", { branchId: B1 }], ["inventory.low", { branchId: B1 }], ["inventory.transfers", { branchId: B1 }], ["inventory.counts", { branchId: B1 }], ["inventory.reports", { branchId: B1 }], ["inventory.countSheet", { storeId: S1 }],
  ["purchase.vendors", {}], ["purchase.indents", { branchId: B1 }], ["purchase.orders", {}], ["purchase.invoices", {}], ["purchase.reports", {}],
  ["production.plans", { date: today }], ["production.batches", {}], ["production.reports", {}],
  ["finance.daily", { date: today, branchId: B1 }], ["finance.expenses", { month, branchId: B1 }], ["finance.payables", {}], ["finance.gst", { month, branchId: B1 }], ["finance.pnl", { month }], ["finance.royalty", { month }], ["finance.monthStatus", { month }],
  ["delivery.board", { branchId: B1 }], ["delivery.reports", { branchId: B1 }],
  ["dashboard.get", { branchId: B1 }], ["mis.catalog", {}], ["mis.views", { scope: "sales_summary" }],
  ["users.list", {}], ["roles.matrix", {}], ["devices.list", {}], ["audit.list", { limit: 200 }], ["franchise.list", {}],
  ["branches.list", {}], ["branches.setup", { branchId: B1 }], ["branches.checklist", { branchId: B1 }], ["settings.get", {}],
];
const roles: [string, () => Promise<Session>][] = [["head office", () => pwd("HO1")], ["branch manager", () => pin("BM1")], ["finance", () => pwd("ACC1")], ["purchase", () => pwd("PUR1")], ["cashier", () => pin("C1")], ["kitchen", () => pin("K1")]];

for (const [label, login] of roles) {
  test(`every page read works for ${label}, or is refused cleanly`, async () => {
    const s = await login(); const bad: string[] = [];
    for (const [name, body] of reads()) {
      try { await actions[name](db, s, body); }
      catch (e: any) { if (!(e?.status && e.status >= 400 && e.status < 500)) bad.push(`${name}: ${e?.message ?? e}`); }
    }
    assert.deepEqual(bad, [], bad.join("\n"));
  });
}

test("every report in the catalogue runs for head office", async () => {
  const s = await pwd("HO1"); const cat = await actions["mis.catalog"](db, s, {}); const bad: string[] = [];
  assert.ok(cat.length >= 30, "catalogue should have the full report set");
  for (const r of cat) { try { const out = await actions["mis.run"](db, s, { report: r.key, from: today, to: today }); assert.ok(Array.isArray(out.columns) && Array.isArray(out.rows)); } catch (e: any) { bad.push(`${r.key}: ${e.message}`); } }
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("platform pages work for the platform admin", async () => {
  const p = SEED_LOGINS.platform;
  const s = (await loadSession(db, (await signInPassword(db, { workspace: p.workspace, who: p.staffCode, password: p.password } as any)).token))!;
  const t = await actions["platform.tenants"](db, s, {}); assert.ok(t.length >= 2);
});
