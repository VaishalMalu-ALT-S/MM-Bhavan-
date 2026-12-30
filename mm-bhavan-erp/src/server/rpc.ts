// The API surface: one named action per business operation. POST /api/rpc/<action> with a JSON body.
// Each handler receives the signed-in Session and enforces permission and scope itself (see svc/*).
import type { Db } from "./db.ts";
import { AppError, bad, type Session } from "./core.ts";
import * as orders from "./svc/orders.ts";
import * as shift from "./svc/shift.ts";
import * as ops from "./svc/ops.ts";
import * as seating from "./svc/seating.ts";
import * as layout from "./svc/layout.ts";
import * as waitlist from "./svc/waitlist.ts";
import * as notify from "./svc/notify.ts";
import * as crud from "./svc/crud.ts";
import * as crm from "./svc/crm.ts";
import * as menu from "./svc/menu.ts";
import * as purchase from "./svc/purchase.ts";
import * as finance from "./svc/finance.ts";
import * as admin from "./svc/admin.ts";
import * as reports from "./svc/reports.ts";
import { q1 } from "./svc/common.ts";
import { require as perm } from "./core.ts";

type H = (db: Db, s: Session, b: any) => Promise<any> | any;
const must = (b: any, ...keys: string[]) => { for (const k of keys) if (b?.[k] === undefined || b?.[k] === null || b?.[k] === "") throw bad(`${k} is required`, "missing_field"); };

export const actions: Record<string, H> = {
  // session & brand
  me: async (db, s) => ({ id: s.userId, name: s.name, staffCode: s.staffCode, lang: s.lang, tenantId: s.tenantId, roles: s.roles.map((r) => ({ key: r.key, name: r.name, perms: r.perms })), branchIds: s.branchIds, deviceId: s.deviceId, platform: s.platform, brand: await admin.brand(db, s.tenantId), branches: await db.query("select id, code, name, status, tax_regime, gstin, fssai_no, upi_vpa, bill_langs, address from branches where id = any($1::uuid[]) order by code", [s.branchIds]) }),
  setLanguage: (db, s, b) => admin.setMyLanguage(db, s, b.lang),
  heartbeat: (db, s) => admin.heartbeat(db, s),
  "alerts.count": async (db, s) => (await q1(db, "select count(*)::int n from alerts where tenant_id=$1 and ack_at is null and (branch_id is null or branch_id = any($2::uuid[]))", [s.tenantId, s.branchIds])),

  // pos & orders
  "pos.catalog": async (db, s, b) => { must(b, "branchId"); perm(s, "pos", "V", b.branchId); const m = await menu.listMenu(db, s, b.branchId, true); return { items: m.filter((i: any) => i.approved && i.active), categories: await db.query("select * from menu_categories where tenant_id=$1 and active order by sort", [s.tenantId]), pick: await q1(db, "select p.*, i.name_en from todays_pick p join menu_items i on i.id=p.item_id where p.tenant_id=$1 and p.active order by p.set_at desc limit 1", [s.tenantId]), variants: await db.query("select * from item_variants where tenant_id=$1 order by is_addon, name_en", [s.tenantId]), tenant: await q1(db, "select service_charge_on, service_charge_pct, prices_tax_inclusive, rounding, loyalty_point_value, discount_limit_default, bill_langs, bill_header, bill_footer, app_name from tenants where id=$1", [s.tenantId]), counters: await db.query("select c.*, (select row_to_json(x) from (select id, no, opened_at, cashier_id from shifts where counter_id=c.id and status='open') x) shift from counters c where c.branch_id=$1 order by c.code", [b.branchId]), zones: await db.query("select * from delivery_zones where branch_id=$1", [b.branchId]) }; },
  "order.save": (db, s, b) => orders.saveOrder(db, s, b),
  "order.kot": (db, s, b) => orders.sendKot(db, s, b.orderId, { rush: b.rush }),
  "order.bill": (db, s, b) => orders.generateBill(db, s, b.orderId),
  "order.pay": (db, s, b) => orders.payOrder(db, s, b.orderId, b.payments),
  "order.confirmUpi": (db, s, b) => orders.confirmUpi(db, s, b.paymentId, b),
  "order.cancel": (db, s, b) => orders.cancelOrder(db, s, b.orderId, b),
  "order.cancelItem": (db, s, b) => orders.cancelItem(db, s, b.orderId, b.itemId, b),
  "order.refund": (db, s, b) => orders.refundOrder(db, s, b.orderId, b),
  "order.hold": (db, s, b) => orders.holdOrder(db, s, b.orderId, b.hold !== false),
  "order.stepBack": (db, s, b) => orders.stepBack(db, s, b.orderId, b.to, b),
  "order.split": (db, s, b) => orders.splitByItems(db, s, b.orderId, b.itemIds),
  "order.equalShares": (db, s, b) => orders.equalShares(b.total, b.n),
  "order.get": (db, s, b) => reports.billDetail(db, s, b.orderId),
  "order.list": async (db, s, b) => {
    perm(s, "orders", "V");
    const br = (await import("./core.ts")).scopeBranches(s, b.branchId);
    return db.query(`select o.id, o.bill_no, o.token_no, o.channel, o.status, o.held, o.total::float, o.created_at, o.is_advance, o.due_at, o.advance_paid::float, t.name table_name, u.name cashier, c.phone, c.name customer,
      (select string_agg(distinct p.mode, ', ') from payments p where p.order_id=o.id and p.status='confirmed') modes,
      (select coalesce(sum(i.qty),0)::int from order_items i where i.order_id=o.id and not i.cancelled) item_count, (select string_agg(i.name, ', ' order by i.name) from order_items i where i.order_id=o.id and not i.cancelled) item_names
      from orders o left join dining_tables t on t.id=o.table_id left join users u on u.id=o.cashier_id left join customers c on c.id=o.customer_id
      where o.branch_id = any($1::uuid[]) and ($2::text is null or o.channel=$2) and ($3::text is null or o.status=$3) and ($4::date is null or o.business_date >= $4) and ($5::date is null or o.business_date <= $5)
        and ($6::uuid is null or o.cashier_id=$6) and ($7::text is null or exists (select 1 from payments p where p.order_id=o.id and p.mode=$7))
        and ($8::text is null or o.bill_no ilike '%'||$8||'%' or c.phone like '%'||$8||'%') and ($9::bool is not true or o.is_advance) and ($10::bool is not true or o.held)
        and ($11::bool is not true or (not o.held and not o.is_advance and o.status in ('placed','in_kitchen','ready','served','billed') and o.business_date >= current_date - 1))
      order by o.created_at desc limit 200`, [br, b.channel ?? null, b.status ?? null, b.from ?? null, b.to ?? null, b.cashierId ?? null, b.mode ?? null, b.q ?? null, b.advanceOnly ?? null, b.heldOnly ?? null, b.openOnly ?? null]);
  },
  "order.reprint": async (db, s, b) => { const o = await q1(db, "select * from orders where id=$1 and tenant_id=$2", [b.orderId, s.tenantId]); if (!o) throw bad("Order not found"); perm(s, "pos", "E", o.branch_id); must(b, "reason"); await (await import("./core.ts")).audit(db, s, { action: b.kind === "kot" ? "kot_reprint" : "bill_reprint", branchId: o.branch_id, entity: b.orderId, entityId: o.bill_no ?? b.orderId, reason: b.reason }); return { ok: true }; },
  "order.advanceDue": async (db, s, b) => { perm(s, "orders", "V"); return db.query("select o.id, o.due_at, o.total::float, o.advance_paid::float, c.name customer, c.phone from orders o left join customers c on c.id=o.customer_id where o.branch_id = any($1::uuid[]) and o.is_advance and o.status not in ('paid','cancelled','refunded') order by o.due_at", [s.branchIds]); },
  "order.takeAdvance": (db, s, b) => crm.takeAdvance(db, s, b),
  "order.releaseAdvance": async (db, s, b) => { const o = await q1(db, "select * from orders where id=$1 and tenant_id=$2", [b.orderId, s.tenantId]); if (!o) throw bad("Order not found"); perm(s, "orders", "E", o.branch_id); return orders.sendKot(db, s, b.orderId); },
  "order.mergeTables": (db, s, b) => orders.mergeTables(db, s, b.fromTableId, b.intoTableId),
  "order.transferTable": (db, s, b) => orders.transferTable(db, s, b.fromTableId, b.toTableId),
  "order.moveItems": (db, s, b) => orders.moveItems(db, s, b.fromOrderId, b.toOrderId, b.itemIds),
  "offline.reserve": (db, s, b) => ops.reserveBillBlock(db, s, b),
  "offline.sync": (db, s, b) => ops.syncBatch(db, s, b.orders),
  "offline.release": (db, s, b) => ops.releaseBlock(db, s, b.blockId),

  // shift
  "shift.open": (db, s, b) => shift.openShift(db, s, b),
  "shift.current": async (db, s, b) => { perm(s, "shift", "V"); const sh = await db.query("select sh.*, c.name counter_name, c.code counter_code, u.name cashier_name from shifts sh join counters c on c.id=sh.counter_id join users u on u.id=sh.cashier_id where sh.branch_id = any($1::uuid[]) and ($2::uuid is null or sh.branch_id=$2) and (sh.status='open' or sh.business_date=current_date) order by sh.no desc", [s.branchIds, b?.branchId ?? null]); const out = []; for (const x of sh) out.push({ ...x, cash: await shift.expected(db, x.id) }); return out; },
  "shift.cashMove": (db, s, b) => shift.cashMove(db, s, b.shiftId, b),
  "shift.report": (db, s, b) => shift.report(db, s, b.shiftId, b.kind),
  "shift.close": (db, s, b) => shift.closeShift(db, s, b.shiftId, b),
  "shift.reopen": (db, s, b) => shift.reopenShift(db, s, b.shiftId, b),
  "shift.dayEnd": (db, s, b) => shift.dayEnd(db, s, b.branchId, b.date),
  "shift.dayStatus": async (db, s, b) => q1(db, "select * from day_end where branch_id=$1 and business_date=coalesce($2::date, current_date)", [b.branchId, b.date ?? null]),
  "shift.openOrders": async (db, s, b) => db.query("select id, bill_no, token_no, status, held, total::float from orders where shift_id=$1 and status not in ('paid','cancelled','refunded')", [b.shiftId]),
  "shift.history": async (db, s, b) => { perm(s, "shift", "V"); return db.query("select sh.id, sh.no, sh.business_date, sh.status, sh.expected_cash::float, sh.counted_total::float, sh.diff::float, sh.diff_reason, c.name counter, u.name cashier from shifts sh join counters c on c.id=sh.counter_id join users u on u.id=sh.cashier_id where sh.branch_id = any($1::uuid[]) order by sh.no desc limit 60", [s.branchIds]); },

  // floor & kitchen
  "floor.state": (db, s, b) => ops.floorState(db, s, b.branchId),
  "floor.setStatus": (db, s, b) => ops.setTableStatus(db, s, b.tableId, b.status, b),
  "floor.captain": (db, s, b) => ops.assignCaptain(db, s, b.tableId, b.captainId ?? null),
  "floor.captains": async (db, s, b) => db.query("select u.id, u.name from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id where u.tenant_id=$1 and r.key='captain' and u.active and (ur.branch_id=$2 or ur.branch_id is null)", [s.tenantId, b.branchId]),
  "floor.reserve": (db, s, b) => seating.reserve(db, s, b),
  "floor.suggest": (db, s, b) => seating.suggest(db, s, b),
  "floor.slots": (db, s, b) => seating.slots(db, s, b),
  "floor.seat": (db, s, b) => seating.seat(db, s, b),
  "floor.saveLayout": (db, s, b) => layout.saveLayout(db, s, b),
  "floor.addTable": (db, s, b) => layout.addTable(db, s, b),
  "floor.updateTable": (db, s, b) => layout.updateTable(db, s, b),
  "floor.deleteTable": (db, s, b) => layout.deleteTable(db, s, b.id),
  "floor.addArea": (db, s, b) => layout.addArea(db, s, b),
  "floor.updateArea": (db, s, b) => layout.updateArea(db, s, b),
  "floor.deleteArea": (db, s, b) => layout.deleteArea(db, s, b.id),
  "wait.list": (db, s, b) => waitlist.list(db, s, b.branchId),
  "wait.join": (db, s, b) => waitlist.join(db, s, b),
  "wait.notify": (db, s, b) => waitlist.notify(db, s, b.id),
  "wait.leave": (db, s, b) => waitlist.leave(db, s, b.id, b.reason),
  "wait.seat": (db, s, b) => seating.seat(db, s, { branchId: b.branchId, waitId: b.id, tableIds: b.tableIds, guests: b.guests }),
  "notify.list": (db, s, b) => notify.list(db, s, b.branchId),
  "notify.resend": (db, s, b) => notify.resend(db, s, b.id),
  "floor.rules": (db, s, b) => seating.getRules(db, b.branchId),
  "floor.setRules": (db, s, b) => seating.setRules(db, s, b.branchId, b.rules ?? {}),
  "floor.reservations": (db, s, b) => seating.listReservations(db, s, b.branchId),
  "floor.cancelReservation": (db, s, b) => seating.cancelReservation(db, s, b.id),
  "kds.stations": (db, s, b) => ops.stationList(db, s, b.branchId),
  "menu.stations": (db, s) => menu.stations(db, s),
  "kds.tickets": (db, s, b) => ops.kdsTickets(db, s, b.branchId, b.station),
  "kds.allDay": (db, s, b) => ops.allDay(db, s, b.branchId, b.station),
  "kds.act": (db, s, b) => ops.kdsAction(db, s, b),
  "kds.pass": (db, s, b) => ops.passScreen(db, s, b.branchId),
  "kds.history": (db, s, b) => ops.kdsHistory(db, s, b.branchId, b.station || undefined),

  // customers & collections
  "customer.lookup": (db, s, b) => crm.lookupCustomer(db, s, b.phone),
  "customer.save": (db, s, b) => crm.saveCustomer(db, s, b),
  "customer.list": (db, s, b) => crm.listCustomers(db, s, b),
  "customer.profile": (db, s, b) => crm.customerProfile(db, s, b.id),
  "customer.marketing": (db, s, b) => crm.marketingList(db, s, b),
  "customer.feedback": (db, s, b) => crm.submitFeedback(db, s, b),
  "customer.erase": (db, s, b) => crm.eraseCustomer(db, s, b.id, b.reason),
  "customer.export": (db, s, b) => crm.exportCustomerData(db, s, b.id),
  "customer.reports": (db, s, b) => crm.customerReports(db, s, b?.branchId),
  "collections.register": (db, s, b) => crm.paymentRegister(db, s, b),
  "collections.importSettlement": (db, s, b) => crm.importSettlement(db, s, b),
  "collections.credit": (db, s) => crm.creditAccounts(db, s),
  "collections.saveCredit": (db, s, b) => crm.saveCreditAccount(db, s, b),
  "collections.ageing": (db, s, b) => crm.ageing(db, s, b.accountId),
  "collections.receive": (db, s, b) => crm.receiveCredit(db, s, b),
  "collections.refunds": (db, s, b) => crm.refundRegister(db, s, b?.branchId),
  "collections.deposit": (db, s, b) => crm.recordDeposit(db, s, b),
  "collections.payouts": (db, s) => finance.payouts(db, s),
  "collections.savePayout": (db, s, b) => finance.aggregatorPayout(db, s, b),
  "collections.settlements": async (db, s) => { perm(s, "collections", "V"); return db.query("select * from settlements where tenant_id=$1 order by settle_date desc limit 40", [s.tenantId]); },
  "collections.deposits": async (db, s) => { perm(s, "collections", "V"); return db.query("select d.*, b.name branch from bank_deposits d join branches b on b.id=d.branch_id where d.branch_id = any($1::uuid[]) order by d.at desc limit 40", [s.branchIds]); },

  // menu & inventory
  "menu.list": (db, s, b) => menu.listMenu(db, s, b?.branchId),
  "menu.categories": (db, s) => menu.categories(db, s),
  "menu.saveItem": (db, s, b) => menu.saveItem(db, s, b),
  "menu.setPhoto": (db, s, b) => menu.setPhoto(db, s, b),
  "menu.approveLocal": (db, s, b) => menu.approveLocalItem(db, s, b.id),
  "menu.availability": (db, s, b) => menu.setAvailability(db, s, b.branchId, b.itemId, b.available),
  "menu.publishPrice": (db, s, b) => menu.publishPrice(db, s, b),
  "menu.priceHistory": (db, s, b) => menu.priceHistory(db, s, b.itemId),
  "menu.priceLists": (db, s) => menu.priceLists(db, s),
  "menu.saveRecipe": (db, s, b) => menu.saveRecipe(db, s, b),
  "menu.recipe": (db, s, b) => menu.recipeFor(db, s, b.itemId, b.materialId),
  "menu.pick": (db, s, b) => menu.setTodaysPick(db, s, b),
  "menu.reports": (db, s, b) => menu.menuReports(db, s, b?.branchId),
  "inventory.stores": (db, s, b) => menu.stores(db, s, b?.branchId),
  "inventory.materials": (db, s) => menu.materials(db, s),
  "inventory.saveMaterial": (db, s, b) => menu.saveMaterial(db, s, b),
  "inventory.stock": (db, s, b) => menu.stockOnHand(db, s, b.branchId),
  "inventory.low": (db, s, b) => menu.lowStock(db, s, b?.branchId),
  "inventory.issue": (db, s, b) => menu.issueToKitchen(db, s, b),
  "inventory.wastage": (db, s, b) => menu.recordWastage(db, s, b),
  "inventory.transfer": (db, s, b) => menu.createTransfer(db, s, b),
  "inventory.confirmTransfer": (db, s, b) => menu.confirmTransfer(db, s, b.transferId, b.received),
  "inventory.transfers": (db, s, b) => menu.listTransfers(db, s, b?.branchId),
  "inventory.countSheet": (db, s, b) => menu.countSheet(db, s, b.storeId),
  "inventory.submitCount": (db, s, b) => menu.submitCount(db, s, b),
  "inventory.approveCount": (db, s, b) => menu.approveCount(db, s, b.countId, b),
  "inventory.counts": (db, s, b) => menu.counts(db, s, b?.branchId),
  "inventory.reports": (db, s, b) => menu.inventoryReports(db, s, b?.branchId),
  "inventory.setLevels": async (db, s, b) => { perm(s, "inventory", "E"); must(b, "storeId", "materialId"); await db.query("update stock_levels set reorder_level=coalesce($3,reorder_level), par_level=coalesce($4,par_level) where store_id=$1 and material_id=$2 and tenant_id=$5", [b.storeId, b.materialId, b.reorder ?? null, b.par ?? null, s.tenantId]); return { ok: true }; },

  // purchase & production
  "purchase.vendors": (db, s) => purchase.vendors(db, s),
  "purchase.saveVendor": (db, s, b) => purchase.saveVendor(db, s, b),
  "purchase.indent": (db, s, b) => purchase.createIndent(db, s, b),
  "purchase.decideIndent": (db, s, b) => purchase.decideIndent(db, s, b.id, b.approve !== false),
  "purchase.indents": (db, s, b) => purchase.indents(db, s, b?.branchId),
  "purchase.createPO": (db, s, b) => purchase.createPO(db, s, b),
  "purchase.orders": (db, s, b) => purchase.purchaseOrders(db, s, b?.status),
  "purchase.receive": (db, s, b) => purchase.receiveGrn(db, s, b),
  "purchase.invoice": (db, s, b) => purchase.enterInvoice(db, s, b),
  "purchase.approveInvoice": (db, s, b) => purchase.approveInvoice(db, s, b.id, b),
  "purchase.invoices": (db, s) => purchase.invoices(db, s),
  "purchase.reports": (db, s) => purchase.purchaseReports(db, s),
  "production.plan": (db, s, b) => purchase.buildPlan(db, s, b),
  "production.plans": (db, s, b) => purchase.plans(db, s, b.date),
  "production.start": (db, s, b) => purchase.startBatch(db, s, b),
  "production.close": (db, s, b) => purchase.closeBatch(db, s, b.batchId, b),
  "production.qc": (db, s, b) => purchase.signOffQc(db, s, b.batchId, b),
  "production.dispatch": (db, s, b) => purchase.dispatchBatch(db, s, b),
  "production.batches": (db, s) => purchase.batches(db, s),
  "production.reports": (db, s) => purchase.productionReports(db, s),

  // finance
  "finance.addExpense": (db, s, b) => finance.addExpense(db, s, b),
  "finance.expenses": (db, s, b) => finance.expenses(db, s, b),
  "finance.payables": (db, s) => finance.payablesDue(db, s),
  "finance.paySupplier": (db, s, b) => finance.paySupplier(db, s, b.invoiceId),
  "finance.gst": (db, s, b) => finance.gstSummary(db, s, b),
  "finance.daily": (db, s, b) => finance.dailySummary(db, s, b),
  "finance.pnl": (db, s, b) => finance.branchPnl(db, s, b),
  "finance.closeMonth": (db, s, b) => finance.closeMonth(db, s, b.month),
  "finance.reopenMonth": (db, s, b) => finance.reopenMonth(db, s, b.month, b.reason),
  "finance.monthStatus": (db, s, b) => finance.monthStatus(db, s, b.month),
  "finance.generateRoyalty": (db, s, b) => finance.generateRoyalty(db, s, b.month),
  "finance.royalty": (db, s, b) => finance.royaltyStatements(db, s, b?.month),
  "finance.approveRoyalty": (db, s, b) => finance.approveRoyalty(db, s, b.id),
  "finance.royaltyPayment": (db, s, b) => finance.recordRoyaltyPayment(db, s, b.id, b.amount),
  "finance.export": (db, s, b) => finance.exportAccounts(db, s, b),
  "finance.invoices": (db, s) => purchase.invoices(db, s),
  "finance.enterInvoice": (db, s, b) => purchase.enterInvoice(db, s, b),
  "finance.approveInvoice": (db, s, b) => purchase.approveInvoice(db, s, b.id, b),

  // delivery
  "delivery.board": async (db, s, b) => { await finance.sweepExpired(db, s, b.branchId).catch(() => null); return finance.deliveryBoard(db, s, b.branchId); },
  "delivery.receive": (db, s, b) => finance.receiveAggregatorOrder(db, s, b),
  "delivery.accept": (db, s, b) => finance.acceptAggregator(db, s, b.orderId, b.prepMinutes ?? 20),
  "delivery.reject": (db, s, b) => finance.rejectAggregator(db, s, b.orderId, b.reason),
  "delivery.progress": (db, s, b) => finance.aggregatorProgress(db, s, b.orderId, b.status),
  "delivery.platform": (db, s, b) => finance.setPlatform(db, s, b),
  "delivery.zone": (db, s, b) => finance.saveZone(db, s, b),
  "delivery.zoneDelete": (db, s, b) => finance.deleteZone(db, s, b.id),
  "finance.voidExpense": (db, s, b) => finance.voidExpense(db, s, b.id, b.reason),
  "purchase.setVendorActive": (db, s, b) => crud.setVendorActive(db, s, b.id, b.active),
  "collections.setCreditActive": (db, s, b) => crud.setCreditActive(db, s, b.id, b.active),
  "inventory.deleteMaterial": (db, s, b) => crud.deleteMaterial(db, s, b.id),
  "delivery.rider": (db, s, b) => finance.assignRider(db, s, b.orderId, b.riderId),
  "delivery.status": (db, s, b) => finance.deliveryStatus(db, s, b.orderId, b.status, b.cashCollected),
  "delivery.settleCash": (db, s, b) => finance.settleRiderCash(db, s, b.orderId),
  "delivery.issue": (db, s, b) => finance.logIssue(db, s, b),
  "delivery.sync": async (db, s) => finance.processPlatformSync(db, s.tenantId),
  "delivery.reports": (db, s, b) => finance.deliveryReports(db, s, b?.branchId),

  // dashboard & MIS
  "dashboard.get": (db, s, b) => reports.dashboard(db, s, b ?? {}),
  "dashboard.ack": (db, s, b) => reports.ackAlert(db, s, b.id),
  "mis.catalog": (db, s) => reports.reportCatalog(s),
  "mis.run": (db, s, b) => reports.runReport(db, s, b.report, b),
  "mis.drill": (db, s, b) => reports.drillBills(db, s, b),
  "mis.saveView": (db, s, b) => reports.saveView(db, s, b),
  "mis.views": (db, s, b) => reports.savedViews(db, s, b.scope),
  "mis.deleteView": (db, s, b) => reports.deleteView(db, s, b.id),

  // admin
  "users.list": (db, s) => admin.users(db, s),
  "users.save": (db, s, b) => admin.saveUser(db, s, b),
  "users.unassign": (db, s, b) => admin.removeRoleAssignment(db, s, b.id),
  "roles.list": (db, s) => admin.rolesList(db, s),
  "roles.save": (db, s, b) => admin.saveRole(db, s, b),
  "roles.matrix": (db, s) => admin.permissionMatrix(db, s),
  "devices.list": (db, s, b) => admin.devices(db, s, b?.branchId),
  "devices.register": (db, s, b) => admin.registerDevice(db, s, b),
  "devices.active": (db, s, b) => admin.setDeviceActive(db, s, b.id, b.active),
  "audit.list": (db, s, b) => admin.auditLog(db, s, b ?? {}),
  "branches.list": (db, s) => admin.branches(db, s),
  "branches.save": (db, s, b) => admin.saveBranch(db, s, b),
  "branches.setup": (db, s, b) => admin.branchSetup(db, s, b.branchId),
  "branches.checklist": (db, s, b) => admin.goLiveChecklist(db, s, b.branchId),
  "branches.goLive": (db, s, b) => admin.goLive(db, s, b.branchId),
  "branches.close": (db, s, b) => admin.closeBranch(db, s, b.branchId, b.reason),
  "branches.copy": (db, s, b) => admin.copyBranch(db, s, b),
  "branches.counter": (db, s, b) => admin.saveCounter(db, s, b),
  "branches.area": (db, s, b) => admin.saveArea(db, s, b),
  "branches.table": (db, s, b) => admin.saveTable(db, s, b),
  "franchise.list": (db, s) => admin.franchiseGroups(db, s),
  "franchise.save": (db, s, b) => admin.saveFranchise(db, s, b),
  "settings.get": (db, s) => admin.getSettings(db, s),
  "settings.save": (db, s, b) => admin.saveSettings(db, s, b),
  "settings.integration": (db, s, b) => admin.saveIntegration(db, s, b),
  "settings.template": (db, s, b) => admin.saveTemplate(db, s, b),
  "settings.supportAccess": (db, s, b) => admin.grantSupportAccess(db, s, b.hours),
  "platform.tenants": (db, s) => admin.platformTenants(db, s),
  "platform.createTenant": (db, s, b) => admin.createTenant(db, s, b),
  "platform.support": (db, s, b) => admin.supportCheck(db, s, b.tenantId),
};

export const publicActions = new Set(["login.pin", "login.password", "brand.public"]);
export { AppError };
