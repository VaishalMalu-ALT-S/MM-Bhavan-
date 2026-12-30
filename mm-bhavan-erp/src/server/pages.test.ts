// Page-to-server contract: each call below uses the exact payload shape the matching page sends.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, signInPassword, loadSession, totp, type Session } from "./core.ts";
import { actions } from "./rpc.ts";

let db: Db; let HO: Session; let HOTOKEN = ""; let B1: string; let KITCHEN: string, MAIN: string, MAIN2: string;
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const month = today.slice(0, 7);
const A = (name: string, body: any = {}, s = HO) => actions[name](db, s, body);
const mat = async (name: string) => (await db.query("select id from materials where name=$1 and tenant_id=$2", [name, HO.tenantId]))[0].id as string;

before(async () => {
  db = await testDb(); await seed(db);
  const u = (await db.query("select totp_secret from users where staff_code='HO1' and tenant_id=(select id from tenants where slug='mmbhavan')"))[0];
  HOTOKEN = (await signInPassword(db, { workspace: "mmbhavan", who: "HO1", password: (SEED_LOGINS.password as any).HO1, code: u.totp_secret ? totp(u.totp_secret) : undefined })).token;
  HO = (await loadSession(db, HOTOKEN))!;
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id;
  KITCHEN = (await db.query("select id from stores where branch_id=$1 and kind='kitchen'", [B1]))[0].id; MAIN = (await db.query("select id from stores where branch_id=$1 and kind='main'", [B1]))[0].id;
  MAIN2 = (await db.query("select s.id from stores s join branches b on b.id=s.branch_id where b.code='TN02' and s.kind='main'"))[0]?.id;
});

test("menu page: item, price, recipe, today's pick", async () => {
  const cat = (await A("menu.categories"))[0].id;
  const r = await A("menu.saveItem", { shortCode: "TST", nameEn: "Test Kesari", nameTa: "கேசரி", categoryId: cat, station: "sweets", taxRate: 5, sac: "9963", prepSecs: 300, packingCharge: 5, serveFrom: null, serveTo: null, allergens: ["nuts"], veg: true, jain: false });
  const id = r.id ?? (await db.query("select id from menu_items where short_code='TST'"))[0].id;
  const pl = (await A("menu.priceLists"))[0].id;
  await A("menu.publishPrice", { itemId: id, priceListId: pl, price: 55, effectiveFrom: new Date(Date.now() + 120000).toISOString() });
  assert.equal((await A("menu.priceHistory", { itemId: id })).length, 1);
  const rice = await mat("Rice");
  await A("menu.saveRecipe", { itemId: id, lines: [{ materialId: rice, qty: 0.05 }], yieldQty: 1, wastagePct: 2 });
  assert.equal((await A("menu.recipe", { itemId: id }))[0].version, 1);
  await A("menu.pick", { itemId: id, price: 60 });
  await A("menu.availability", { branchId: B1, itemId: id, available: false });
  assert.equal((await A("menu.list", { branchId: B1 })).find((i: any) => i.id === id).available, false);
});

test("inventory page: wastage, issue, transfer, receive, count and approval", async () => {
  const milk = await mat("Milk");
  await A("inventory.wastage", { storeId: KITCHEN, materialId: milk, qty: 0.5, reason: "spilled".replace("spilled", "spillage"), note: "tray" });
  await A("inventory.issue", { fromStoreId: MAIN, toStoreId: KITCHEN, lines: [{ materialId: milk, qty: 1 }] });
  if (MAIN2) {
    const t = await A("inventory.transfer", { fromStoreId: MAIN, toStoreId: MAIN2, lines: [{ materialId: milk, qty: 2 }], challan: undefined });
    const tr = (await A("inventory.transfers", { branchId: B1 })).find((x: any) => x.status === "in_transit");
    assert.ok(tr);
    await A("inventory.confirmTransfer", { transferId: tr.id, received: tr.lines.map((l: any) => ({ materialId: l.materialId, qty: l.sent })) });
    assert.ok(t);
  }
  const sheet = await A("inventory.countSheet", { storeId: KITCHEN });
  const c = await A("inventory.submitCount", { storeId: KITCHEN, kind: "daily", lines: sheet.slice(0, 2).map((r: any) => ({ materialId: r.material_id, counted: Math.max(0, r.expected - 1) })) });
  const bmPin = (SEED_LOGINS.pin as any).BM1;
  await A("inventory.approveCount", { countId: c.countId, reason: "Counted twice", approvalPin: bmPin });
  assert.equal((await A("inventory.counts", { branchId: B1 }))[0].status, "approved");
  await A("inventory.setLevels", { storeId: MAIN, materialId: milk, reorder: 5, par: 40 });
});

test("purchase page: indent, order, receive, invoice", async () => {
  const milk = await mat("Milk");
  await A("purchase.indent", { branchId: B1, storeId: MAIN, fromReorder: true, lines: undefined }).catch((e: any) => assert.equal(e.code, "empty"));
  const bm = (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: "BM1", pin: (SEED_LOGINS.pin as any).BM1 })).token))!;
  const ind = await A("purchase.indent", { branchId: B1, storeId: MAIN, neededBy: today, fromReorder: false, lines: [{ materialId: milk, qty: 20 }] }, bm);
  await assert.rejects(A("purchase.decideIndent", { id: ind.id, approve: true }, bm), /own indent/);
  await A("purchase.decideIndent", { id: ind.id, approve: true });
  const v = (await A("purchase.vendors"))[0];
  await A("purchase.createPO", { vendorId: v.id, storeId: MAIN, sentVia: "email", lines: [{ materialId: milk, qty: 20, rate: 52 }] });
  const po = (await A("purchase.orders", {}))[0]; assert.ok(po.lines.length && Array.isArray(po.grns));
  await A("purchase.receive", { poId: po.id, lines: [{ materialId: milk, accepted: 20, short: 0, rejected: 0 }] });
  const po2 = (await A("purchase.orders", {}))[0]; assert.equal(po2.grns.length, 1);
  const inv = await A("purchase.invoice", { poId: po.id, grnId: po2.grns[0].id, invNo: "INV-9", invDate: today, amount: 1040 });
  assert.ok(["matched", "held"].includes(inv.status));
});

test("production page: plan, batch, close, qc", async () => {
  const semi = (await db.query("select id from materials where semi_finished and tenant_id=$1 limit 1", [HO.tenantId]))[0];
  if (!semi) return;
  await A("production.plan", { storeId: KITCHEN, date: today });
  await A("production.plans", { date: today });
  const b = await A("production.start", { storeId: KITCHEN, materialId: semi.id, expectedYield: 10, planId: undefined }).catch((e: any) => { assert.ok(["no_recipe", "insufficient"].includes(e.code), e.message); return null; });
  if (b) { await A("production.close", { batchId: b.id, actualYield: 9.8, useByHours: 24 }); await A("production.qc", { batchId: b.id, taste: true, consistency: true, temperature: 70, note: "ok" }); }
});

test("collections, delivery and customers pages", async () => {
  const cu = await A("customer.save", { phone: "9876501234", name: "Test Guest", email: undefined, diet: "veg", birthday: "1990-05-05", tags: ["vip"], consent: true });
  const id = cu.id ?? (await A("customer.list", { q: "9876501234" }))[0].id;
  assert.ok((await A("customer.profile", { id })).customer);
  assert.ok((await A("customer.export", { id })));
  await A("customer.erase", { id, reason: "DPDP request" });
  const acc = await A("collections.saveCredit", { branchId: B1, name: "Temple Trust", limit: 5000, termsDays: 15, approvalPin: (SEED_LOGINS.pin as any).BM1 });
  const accounts = await A("collections.credit"); assert.ok(accounts.length);
  await A("collections.ageing", { accountId: accounts[0].id });
  await A("collections.deposit", { branchId: B1, amount: 1000, bankRef: "SLIP1", date: undefined });
  await A("collections.savePayout", { branchId: B1, platform: "swiggy", from: today, to: today, commission: 10, taxDeducted: 2, netReceived: undefined });
  await A("collections.importSettlement", { branchId: B1, provider: "razorpay", date: today, fee: 0, ref: undefined, lines: [{ utr: "NOPE123456", amount: 10 }] });
  const r = await A("delivery.receive", { branchId: B1, platform: "swiggy", extRef: "SW-1", items: [{ shortCode: "IDL", qty: 2 }], address: undefined });
  assert.ok(r.orderId);
  await A("delivery.accept", { orderId: r.orderId, prepMinutes: 20 });
  await A("delivery.progress", { orderId: r.orderId, status: "ready" });
  await A("delivery.progress", { orderId: r.orderId, status: "picked_up" });
  await A("delivery.zone", { branchId: B1, name: "Test zone", charge: 20, maxKm: 3 });
  await A("delivery.platform", { branchId: B1, platform: "zomato", autoAccept: true });
  await A("delivery.issue", { branchId: B1, orderId: r.orderId, kind: "Missing item", detail: "x" });
  const sync = await A("delivery.sync"); assert.ok("pending" in sync);
  assert.ok(acc);
});

test("finance page: expense, royalty, month close", async () => {
  await A("finance.addExpense", { category: "Gas", amount: 1800, spentOn: today, docRef: "BILL-77", note: undefined, branchId: B1 });
  assert.equal((await A("finance.expenses", { month, branchId: B1 })).length, 1);
  await A("finance.generateRoyalty", { month }).catch((e: any) => assert.ok(e.status < 500, e.message));
  await A("finance.closeMonth", { month });
  await assert.rejects(A("finance.addExpense", { category: "Gas", amount: 10, spentOn: today, docRef: "B2", branchId: B1 }));
  await A("finance.reopenMonth", { month, reason: "Late bill" });
});

test("users, roles, branch and settings pages", async () => {
  const roles = (await A("roles.matrix")).roles; const cashier = roles.find((r: any) => r.key === "cashier");
  const u = await A("users.save", { id: undefined, staffCode: "NEW1", name: "New Cashier", email: undefined, phone: "9000000001", lang: "ta", twoStep: false, pin: "8642", password: undefined, assign: [{ roleId: cashier.id, branchId: B1 }] });
  await A("users.save", { id: u.id, staffCode: "NEW1", name: "New Cashier", pin: "9753" });
  await A("users.save", { id: u.id, staffCode: "NEW1", name: "New Cashier", active: false });
  const perms = Object.fromEntries(["pos", "orders"].map((m) => [m, "V"]));
  const role = await A("roles.save", { name: "Viewer", level: "branch", permissions: perms, discountLimitPct: 0, refundLimit: 0, cashDiffLimit: 0, canApprove: false });
  await A("roles.save", { id: role.id, name: "Viewer", level: "branch", permissions: { ...perms, dashboard: "V" }, discountLimitPct: 0, refundLimit: 0, cashDiffLimit: 0, canApprove: false });
  const nb = await A("branches.copy", { fromBranchId: B1, code: "TN09", name: "Test Branch", address: "1 Test St" });
  HO = (await loadSession(db, HOTOKEN))!;     // a real request reloads the session, so the new branch is in scope
  const setup = await A("branches.setup", { branchId: nb.id }); assert.ok(setup.counters.length && setup.areas.length);
  assert.equal(setup.checklist.ready, false);
  await A("branches.counter", { branchId: nb.id, code: "C9", name: "Counter 9", billPrefix: "Z" });
  await A("branches.area", { branchId: nb.id, name: "Patio", tables: [{ name: "P1", seats: 4 }, { name: "P2", seats: 4 }] });
  const dev = await A("devices.register", { branchId: nb.id, kind: "printer", name: "Printer 1", counterId: undefined, station: undefined, paperMm: 58 }); assert.ok(dev.deviceToken);
  await A("settings.save", { service_charge_on: true, service_charge_pct: 5, primary_color: "#02553B", discount_limit_default: 10 });
  await assert.rejects(A("settings.save", { primary_color: "green" }));
  await A("settings.integration", { kind: "payment", name: "Razorpay", secret: "rzp_test_123456" });
  await A("settings.template", { kind: "bill_receipt", channel: "whatsapp", body: "Thanks {name}" });
  const g = await A("settings.get"); assert.ok(g.integrations[0].secret_hint && !JSON.stringify(g).includes("rzp_test_123456"));
  assert.ok(g.changes.length >= 3);
  await A("franchise.save", { name: "Test Franchise", ownerName: "X", agreementRef: "A1", royaltyPct: 5, marketingPct: 1, minMonthly: 0, softwareFee: 0, customerDataOwner: "brand", includesAggregator: false, canAddLocalItems: false });
});
