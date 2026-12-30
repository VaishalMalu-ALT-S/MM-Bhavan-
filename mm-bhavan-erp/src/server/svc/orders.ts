// Orders: create, KOT, bill, pay, cancel, refund. BR-POS-*, BR-ORD-*, BR-COL-*, BR-SHF-01, BR-FLR-01/02, AC-MNU-03.
import type { Db } from "../db.ts";
import { audit, require as perm, requireApproval, maxDiscountLimit, type Session } from "../core.ts";
import { priceOrder, financialYear, businessDate, inServingWindow, pointsEarned, creditCheck, type Channel } from "../../lib/billing.ts";
import { publish } from "../bus.ts";
import { q1, r2, raise, loadTenant, loadBranch, loadOrder, need, bad, conflict, notFound, AppError } from "./common.ts";

export type LineIn = { itemId: string; qty: number; variantIds?: string[]; notes?: string };
export type OrderIn = {
  orderId?: string; branchId: string; counterId?: string; channel: Channel; tableId?: string | null; covers?: number; customerPhone?: string | null; customerName?: string | null;
  lines: LineIn[]; discountPct?: number; discountFlat?: number; coupon?: string | null; pointsToRedeem?: number; removeServiceCharge?: boolean;
  approvalPin?: string; approvalReason?: string; offlineId?: string; at?: string; notes?: string; deliveryZone?: string; deliveryAddress?: string; prepMinutes?: number;
  advance?: { dueAt: string; amount: number } | null; extRef?: string;
};

const STATUS_RANK: Record<string, number> = { placed: 0, in_kitchen: 1, ready: 2, served: 3, billed: 4, paid: 5 };
const CLOSED = ["paid", "cancelled", "refunded"];

export async function event(db: Db, tenantId: string, orderId: string, userId: string | null, from: string | null, to: string | null, note: string) {
  await db.query("insert into order_events(tenant_id,order_id,user_id,from_status,to_status,note) values($1,$2,$3,$4,$5,$6)", [tenantId, orderId, userId, from, to, note]);
}
/** Status moves forward only (BR-ORD-03). Later kitchen activity is still logged on the timeline. */
export async function bump(db: Db, o: any, to: string, userId: string | null, note: string) {
  if (!(to in STATUS_RANK) || !(o.status in STATUS_RANK) || STATUS_RANK[to] <= STATUS_RANK[o.status]) { await event(db, o.tenant_id, o.id, userId, o.status, o.status, note); return o.status; }
  await db.query("update orders set status=$2 where id=$1", [o.id, to]);
  await event(db, o.tenant_id, o.id, userId, o.status, to, note);
  o.status = to;
  return to;
}

// ---- pricing ---------------------------------------------------------------------------------------------
async function priceListFor(db: Db, branch: any, channel: Channel) {
  if (channel === "swiggy" || channel === "zomato") {
    const agg = await q1(db, "select id from price_lists where tenant_id=$1 and channel='aggregator' limit 1", [branch.tenant_id]);   // BR-DLV-01
    if (agg) return agg.id as string;
  }
  need(branch.price_list_id, "This branch has no price list yet", "no_price_list");
  return branch.price_list_id as string;
}

async function recipeCost(db: Db, itemId: string, at: Date, branchId: string) {
  const r = await q1(db, "select id, yield_qty, wastage_pct from recipes where item_id=$1 and effective_from <= $2 order by effective_from desc, version desc limit 1", [itemId, at.toISOString()]);
  if (!r) return { recipeId: null as string | null, cost: null as number | null };
  const rows = await db.query(
    `select rl.qty, coalesce(sl.avg_cost, m.last_cost) as cost from recipe_lines rl join materials m on m.id=rl.material_id
     left join stock_levels sl on sl.material_id=m.id and sl.store_id=(select id from stores where branch_id=$2 and kind='main' limit 1) where rl.recipe_id=$1`, [r.id, branchId]);
  const sum = rows.reduce((t, x) => t + x.qty * x.cost, 0);
  return { recipeId: r.id as string, cost: r2((sum / r.yield_qty) * (1 + r.wastage_pct / 100)) };   // BR-MNU-03: snapshot of the bill date
}

type Resolved = { itemId: string; name: string; code: string; veg: boolean; qty: number; rate: number; variant: string | null; addons: any[]; notes: string | null; taxRate: number; sac: string; station: string; prep: number; recipeId: string | null; unitCost: number | null };

async function resolveLines(db: Db, s: Session, branch: any, o: OrderIn, at: Date): Promise<Resolved[]> {
  need(o.lines.length > 0, "Add at least one item");
  const plId = await priceListFor(db, branch, o.channel);
  const ids = [...new Set(o.lines.map((l) => l.itemId))];
  const items = await db.query("select * from menu_items where tenant_id=$1 and id = any($2::uuid[])", [s.tenantId, ids]);
  const prices = await db.query("select distinct on (item_id) item_id, price from price_list_entries where price_list_id=$1 and item_id = any($2::uuid[]) and effective_from <= $3 order by item_id, effective_from desc", [plId, ids, at.toISOString()]);
  const avail = await db.query("select item_id, available from item_availability where branch_id=$1 and item_id = any($2::uuid[])", [branch.id, ids]);
  const out: Resolved[] = [];
  for (const l of o.lines) {
    need(Number.isFinite(l.qty) && l.qty > 0 && l.qty <= 500, "Quantity must be between 1 and 500");
    const it = items.find((x) => x.id === l.itemId);
    if (!it || !it.active) throw bad("That item is not on the menu", "item_missing");
    if (!it.approved) throw bad(`${it.name_en} is waiting for head office approval`, "item_unapproved");
    if (avail.find((a) => a.item_id === it.id && a.available === false)) throw bad(`${it.name_en} is unavailable`, "unavailable");        // BR-POS-08
    if (!inServingWindow(it.serve_from, it.serve_to, at)) throw bad(`${it.name_en} is served ${String(it.serve_from).slice(0, 5)} to ${String(it.serve_to).slice(0, 5)}`, "outside_window");  // AC-POS-05
    const price = prices.find((p) => p.item_id === it.id);
    if (!price) throw bad(`${it.name_en} has no price in this price list`, "no_price");
    let rate = price.price; const addons: any[] = []; const vnames: string[] = [];
    if (l.variantIds?.length) {
      const vs = await db.query("select * from item_variants where item_id=$1 and id = any($2::uuid[])", [it.id, l.variantIds]);
      need(vs.length === l.variantIds.length, "A selected option no longer exists");
      for (const v of vs) { rate += v.price_delta; vnames.push(v.name_en); if (v.is_addon) addons.push({ id: v.id, name: v.name_en, delta: v.price_delta }); }
    }
    const rc = await recipeCost(db, it.id, at, branch.id);
    out.push({ itemId: it.id, name: it.name_en, code: it.short_code, veg: it.veg, qty: l.qty, rate: r2(rate), variant: vnames.join(", ") || null, addons, notes: l.notes?.slice(0, 200) ?? null, taxRate: it.tax_rate, sac: it.sac, station: it.station, prep: it.prep_secs, recipeId: rc.recipeId, unitCost: rc.cost });
  }
  return out;
}

async function applyCustomer(db: Db, s: Session, phone?: string | null, name?: string | null) {
  if (!phone) return null;
  need(/^[6-9]\d{9}$/.test(phone), "Enter a 10 digit mobile number", "bad_phone");
  const found = await q1(db, "select * from customers where tenant_id=$1 and phone=$2", [s.tenantId, phone]);   // BR-CUS-01
  if (found) { if (found.erased_at) throw bad("This customer asked for their data to be erased", "erased"); return found; }
  return (await db.query("insert into customers(tenant_id,phone,name) values($1,$2,$3) returning *", [s.tenantId, phone, name ?? null]))[0];
}

/** Recalculate and store totals from the order's own lines and its stored discount settings. */
export async function recompute(tx: Db, orderId: string) {
  const o = await q1(tx, "select * from orders where id=$1", [orderId]);
  const branch = await q1(tx, "select * from branches where id=$1", [o.branch_id]);
  const tenant = await loadTenant(tx, o.tenant_id);
  const lines = await tx.query("select oi.*, mi.packing_charge from order_items oi join menu_items mi on mi.id=oi.item_id where oi.order_id=$1 and not oi.cancelled", [orderId]);
  const packs = o.channel === "dine_in" ? false : true;
  const zone = o.delivery_zone ? await q1(tx, "select charge from delivery_zones where branch_id=$1 and name=$2", [o.branch_id, o.delivery_zone]) : null;
  const delivery = o.channel === "own_delivery" ? zone?.charge ?? o.delivery_charge ?? 0 : 0;
  const p = priceOrder(lines.map((l) => ({ qty: l.qty, rate: l.rate, taxRate: l.tax_rate, packing: packs ? l.packing_charge : 0 })), {
    regime: branch.tax_regime, inclusive: tenant.prices_tax_inclusive, channel: o.channel,
    discountPct: o.discount_flat == null ? o.discount_pct ?? undefined : undefined, discountFlat: o.discount_flat ?? undefined, pointsValue: o.points_value,
    serviceChargePct: tenant.service_charge_on && !o.remove_service && o.channel === "dine_in" ? tenant.service_charge_pct : 0,   // BR-POS-10
    deliveryCharge: delivery, extraTaxRate: branch.gst_rate, rounding: tenant.rounding,
  });
  await tx.query("update orders set subtotal=$2,discount=$3,packing=$4,service_charge=$5,taxable=$6,cgst=$7,sgst=$8,platform_tax=$9,round_off=$10,total=$11,bill_type=$12,delivery_charge=$13 where id=$1",
    [orderId, p.subtotal, p.discount, p.packing, p.serviceCharge, p.taxable, p.cgst, p.sgst, p.platformTax, p.roundOff, p.total, p.billType, p.deliveryCharge]);
  return p;
}

/** Create a new order, or replace the unsent lines of an open one. */
export async function saveOrder(db: Db, s: Session, o: OrderIn) {
  return db.tx(async (tx) => {
    perm(s, "pos", "E", o.branchId);
    const branch = await loadBranch(tx, s, o.branchId);
    need(branch.status === "live", branch.status === "closed" ? "This branch is closed and read-only" : "This branch is not live yet", "branch_not_live");
    const tenant = await loadTenant(tx, s.tenantId);
    const at = o.at ? new Date(o.at) : new Date();
    need(at.getTime() <= Date.now() + 120000, "Order time is in the future", "bad_time");

    // idempotency for offline sync (AC-POS-02)
    if (o.offlineId) { const dup = await q1(tx, "select * from orders where tenant_id=$1 and offline_id=$2", [s.tenantId, o.offlineId]); if (dup) return { order: dup, duplicate: true }; }

    let existing: any = null;
    if (o.orderId) { existing = await loadOrder(tx, s, o.orderId); need(!CLOSED.includes(existing.status), "This order is closed and cannot be edited", "order_closed"); need(!existing.bill_no, "The bill is generated. Cancel the bill to edit.", "order_billed"); }   // BR-POS-06
    const counterId = o.counterId ?? existing?.counter_id ?? null;
    need(counterId, "Choose a counter", "no_counter");
    const shift = await q1(tx, "select * from shifts where counter_id=$1 and status='open'", [counterId]);
    if (!shift) throw new AppError(409, "no_open_shift", "Billing is blocked until a shift is open on this counter. Open a shift first.");   // BR-SHF-01, AC-SHF-02

    let table: any = null;
    if (o.channel === "dine_in") {
      need(o.tableId, "Pick a table for a dine-in order", "no_table");
      table = await q1(tx, "select * from dining_tables where id=$1 and tenant_id=$2 and branch_id=$3 for update", [o.tableId, s.tenantId, o.branchId]);
      if (!table) throw notFound("Table not found");
      need(table.status !== "reserved" || existing, "That table is reserved", "table_reserved");
      if (!existing && !tenant.seat_wise_ordering) {                                                                                            // BR-FLR-01
        const open = await q1(tx, "select id from orders where table_id=$1 and status not in ('paid','cancelled','refunded') limit 1", [table.id]);
        if (open) throw conflict("That table already has an open order. Add to it instead.", "table_has_order");
      }
    }
    const lines = await resolveLines(tx, s, branch, o, at);
    const cust = await applyCustomer(tx, s, o.customerPhone, o.customerName);

    // discount authority (BR-POS-07, AC-POS-04)
    const itemTotal = lines.reduce((t, l) => t + l.rate * l.qty, 0);
    const pct = o.discountFlat != null ? (o.discountFlat / Math.max(itemTotal, 1)) * 100 : o.discountPct ?? 0;
    need(pct >= 0 && pct <= 100, "Discount must be between 0 and 100 percent", "bad_discount");
    let approverId: string | null = null;
    if (pct > maxDiscountLimit(s) + 1e-9) {
      approverId = await requireApproval(tx, s, o.branchId, { kind: "discount", pct }, o.approvalPin, o.approvalReason);
      await audit(tx, s, { action: "discount_over_limit", branchId: o.branchId, entity: "order", entityId: o.orderId ?? o.offlineId, reason: o.approvalReason, approverId, next: { pct: r2(pct) } });
      await raise(tx, s.tenantId, o.branchId, "discount_over_limit", `Discount of ${r2(pct)}% approved`, `d-${o.orderId ?? o.offlineId ?? Date.now()}`, "info");
    }
    // loyalty redemption (BR-CUS-03: not on the bill that earns them, which is always true here as points post at payment)
    let pointsValue = 0, pointsUsed = 0;
    if (o.pointsToRedeem && o.pointsToRedeem > 0) {
      need(cust, "Add the customer's phone to redeem points", "no_customer");
      need(o.pointsToRedeem <= cust.points, "Customer does not have that many points", "points");
      pointsUsed = o.pointsToRedeem; pointsValue = r2(pointsUsed * tenant.loyalty_point_value);
    }

    let order: any;
    if (existing) {
      await tx.query("delete from order_items where order_id=$1 and kitchen_status='unsent'", [existing.id]);   // sent lines stay (BR-ORD-01)
      order = existing;
    } else {
      const tokenNo = o.channel === "dine_in" ? null : (await q1(tx, "select coalesce(max(token_no),0)+1 n from orders where branch_id=$1 and business_date=$2", [o.branchId, businessDate(at)])).n;
      order = (await tx.query(
        `insert into orders(tenant_id,branch_id,counter_id,shift_id,device_id,channel,table_id,token_no,customer_id,covers,captain_id,cashier_id,offline_id,business_date,created_at,price_list_id,notes,is_advance,due_at,ext_ref,delivery_zone,delivery_address,prep_minutes)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) returning *`,
        [s.tenantId, o.branchId, counterId, shift.id, s.deviceId, o.channel, o.tableId ?? null, tokenNo, cust?.id ?? null, o.covers ?? null, s.roles.some((r) => r.key === "captain") ? s.userId : null, s.userId, o.offlineId ?? null, businessDate(at), at.toISOString(),
          await priceListFor(tx, branch, o.channel), o.notes ?? null, !!o.advance, o.advance?.dueAt ?? null, o.extRef ?? null, o.deliveryZone ?? null, o.deliveryAddress ?? null, o.prepMinutes ?? null]))[0];
      await event(tx, s.tenantId, order.id, s.userId, null, "placed", "Order placed");
      if (table) await tx.query("update dining_tables set status='seated', covers=$2, seated_at=$3, captain_id=coalesce(captain_id,$4) where id=$1", [table.id, o.covers ?? 1, at.toISOString(), s.roles.some((r) => r.key === "captain") ? s.userId : null]);
    }
    for (const l of lines)
      await tx.query("insert into order_items(tenant_id,order_id,item_id,name,short_code,veg,qty,rate,variant,addons,notes,tax_rate,sac,station,prep_secs,recipe_id,unit_cost) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)",
        [s.tenantId, order.id, l.itemId, l.name, l.code, l.veg, l.qty, l.rate, l.variant, JSON.stringify(l.addons), l.notes, l.taxRate, l.sac, l.station, l.prep, l.recipeId, l.unitCost]);
    await tx.query("update orders set discount_pct=$2, discount_flat=$3, coupon=$4, points_redeemed=$5, points_value=$6, customer_id=coalesce($7,customer_id), covers=coalesce($8,covers), notes=coalesce($9,notes), remove_service=$10, is_advance=$11, due_at=$12, release_at=$12 where id=$1",
      [order.id, pct || null, o.discountFlat ?? null, o.coupon ?? null, pointsUsed, pointsValue, cust?.id ?? null, o.covers ?? null, o.notes ?? null, !!o.removeServiceCharge, !!o.advance || order.is_advance, o.advance?.dueAt ?? order.due_at ?? null]);
    const priced = await recompute(tx, order.id);
    if (o.advance) need(o.advance.amount > 0 && o.advance.amount <= priced.total, "Advance must be more than zero and not above the bill", "bad_advance");
    await audit(tx, s, { action: existing ? "order_edit" : "order_create", branchId: o.branchId, entity: "order", entityId: order.id, approverId });
    publish({ tenantId: s.tenantId, branchId: o.branchId, type: "order", data: { id: order.id } });
    return { order: await q1(tx, "select * from orders where id=$1", [order.id]), duplicate: false };
  });
}

// ---- KOT ------------------------------------------------------------------------------------------------
export async function sendKot(db: Db, s: Session, orderId: string, opts: { rush?: boolean } = {}) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "pos", "E", o.branch_id);
    need(!CLOSED.includes(o.status), "This order is closed", "order_closed");
    const items = await tx.query("select * from order_items where order_id=$1 and kitchen_status='unsent' and not cancelled", [orderId]);
    need(items.length > 0, "There is nothing new to send to the kitchen", "nothing_to_send");
    const no = (await q1(tx, "select coalesce(max(no),0)+1 n from kots where branch_id=$1 and created_at::date = current_date", [o.branch_id])).n;
    const stations = [...new Set(items.map((i) => (i.station && i.station !== "none" ? i.station : "meals")))];
    const kots: any[] = [];
    for (const st of stations) {
      const k = (await tx.query("insert into kots(tenant_id,branch_id,order_id,no,station,rush) values($1,$2,$3,$4,$5,$6) returning *", [s.tenantId, o.branch_id, orderId, no, st, !!opts.rush || o.rush]))[0];
      await tx.query("update order_items set kot_id=$1, kitchen_status='new' where order_id=$2 and kitchen_status='unsent' and not cancelled and (case when station is null or station='none' then 'meals' else station end)=$3", [k.id, orderId, st]);
      kots.push(k);
    }
    if (opts.rush) await tx.query("update orders set rush=true where id=$1", [orderId]);
    await bump(tx, o, "in_kitchen", s.userId, `Sent to the kitchen (${stations.join(", ")})`);
    if (o.table_id) await tx.query("update dining_tables set status='ordered' where id=$1 and status in ('seated','ordered','served')", [o.table_id]);
    publish({ tenantId: s.tenantId, branchId: o.branch_id, type: "kot", data: { orderId, no, stations } });
    return { kotNo: no, kots };
  });
}

// ---- Bill ------------------------------------------------------------------------------------------------
export async function generateBill(db: Db, s: Session, orderId: string, opts: { seq?: number; fy?: string } = {}) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "pos", "E", o.branch_id);
    if (o.bill_no) return o;
    need(!["cancelled", "refunded"].includes(o.status), "This order is cancelled", "order_closed");
    const items = await q1(tx, "select count(*)::int n from order_items where order_id=$1 and not cancelled", [orderId]);
    need(items.n > 0, "There are no items to bill");
    const tenant = await loadTenant(tx, s.tenantId);
    const fy = opts.fy ?? financialYear(new Date(), tenant.fy_start_month);
    const counter = await q1(tx, "select * from counters where id=$1", [o.counter_id]);
    need(counter, "This order has no counter to number its bill", "no_counter");
    const seq = opts.seq ?? (await q1(tx, "select next_bill_no($1,$2) n", [o.counter_id, fy])).n;   // BR-POS-01 one continuous series
    const billNo = `${counter.bill_prefix}/${fy}/${String(seq).padStart(5, "0")}`;
    await tx.query("update orders set bill_no=$2, bill_fy=$3, bill_seq=$4, billed_at=now() where id=$1", [orderId, billNo, fy, seq]);
    o.bill_no = billNo;
    await bump(tx, o, "billed", s.userId, `Bill ${billNo} generated`);
    if (o.table_id) await tx.query("update dining_tables set status='bill_printed' where id=$1", [o.table_id]);
    await audit(tx, s, { action: "bill_generate", branchId: o.branch_id, entity: "order", entityId: orderId });
    publish({ tenantId: s.tenantId, branchId: o.branch_id, type: "order", data: { id: orderId } });
    return (await q1(tx, "select * from orders where id=$1", [orderId]))!;
  });
}

// ---- Payment ---------------------------------------------------------------------------------------------
export type PayIn = { mode: "cash" | "upi" | "card" | "wallet" | "credit"; amount: number; tendered?: number; utr?: string; providerRef?: string; creditAccountId?: string; providerConfirmed?: boolean };
export async function payOrder(db: Db, s: Session, orderId: string, pays: PayIn[]) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "pos", "E", o.branch_id);
    need(!CLOSED.includes(o.status), "This order is already closed", "order_closed");
    need(o.bill_no, "Generate the bill first", "no_bill");
    need(pays.length > 0, "Add a payment");
    const confirmedBefore = (await q1(tx, "select coalesce(sum(amount),0) v from payments where order_id=$1 and status='confirmed'", [orderId])).v;
    let due = r2(o.total - confirmedBefore);
    const shift = o.shift_id ? await q1(tx, "select * from shifts where id=$1", [o.shift_id]) : null;
    for (const p of pays) {
      need(Number.isFinite(p.amount) && p.amount > 0, "Payment amount must be above zero");
      if (p.mode === "cash") need(shift && shift.status === "open", "Cash needs an open shift on this counter", "no_open_shift");
      let status: "confirmed" | "pending" = "confirmed";
      if (p.mode === "upi") status = p.providerConfirmed ? "confirmed" : "pending";          // BR-COL-02
      if (p.mode === "card") need(p.providerRef || p.utr, "Enter the card slip reference", "card_ref");
      if (p.mode === "wallet") need(p.providerRef, "Enter the wallet reference", "wallet_ref");
      if (p.mode === "credit") {
        need(p.creditAccountId, "Choose a credit account", "no_credit_account");
        const acc = await q1(tx, "select * from credit_accounts where id=$1 and tenant_id=$2 and active", [p.creditAccountId, s.tenantId]);
        need(acc && acc.approved_by, "This customer is not approved for credit", "credit_not_approved");     // BR-COL-01
        const out = (await q1(tx, "select coalesce(sum(amount),0) v from payments where credit_account_id=$1 and mode='credit' and status='confirmed'", [acc.id])).v
          - (await q1(tx, "select coalesce(sum(amount),0) v from credit_receipts where credit_account_id=$1", [acc.id])).v;
        const chk = creditCheck(acc.credit_limit, out, p.amount);
        if (!chk.ok) throw conflict(`This bill is ₹${chk.over} over the credit limit of ₹${acc.credit_limit}`, "credit_limit");   // AC-COL-02
      }
      const amount = p.mode === "cash" ? Math.min(p.amount, due) : p.amount;       // change is handed back, not recorded
      need(amount > 0, "Nothing is due on this bill", "nothing_due");
      need(status === "pending" || amount <= due + 0.001, "Payment is more than the amount due", "overpay");
      await tx.query("insert into payments(tenant_id,branch_id,order_id,shift_id,mode,amount,status,utr,provider_ref,tendered,credit_account_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [s.tenantId, o.branch_id, orderId, o.shift_id, p.mode, amount, status, p.utr ?? null, p.providerRef ?? null, p.tendered ?? null, p.creditAccountId ?? null]);
      if (status === "confirmed") due = r2(due - amount);
    }
    return settleIfPaid(tx, s, orderId);
  });
}

/** Provider confirmation, or a manager checking the UTR on the bank app, confirms a pending UPI payment (BR-COL-02). */
export async function confirmUpi(db: Db, s: Session, paymentId: string, a: { utr?: string; approvalPin?: string; providerConfirmed?: boolean }) {
  return db.tx(async (tx) => {
    const p = await q1(tx, "select * from payments where id=$1 and tenant_id=$2 for update", [paymentId, s.tenantId]);
    if (!p || p.mode !== "upi") throw notFound("UPI payment not found");
    perm(s, "collections", "E", p.branch_id);
    need(p.status === "pending", "This payment is already settled", "not_pending");
    let by: string | null = null;
    if (!a.providerConfirmed) {
      need(a.utr && /^[A-Za-z0-9]{8,22}$/.test(a.utr), "Enter the UTR from the bank app", "bad_utr");
      by = await requireApproval(tx, s, p.branch_id, { kind: "refund", amount: 0 }, a.approvalPin, "UTR checked by manager");
    }
    await tx.query("update payments set status='confirmed', utr=coalesce($2,utr), confirmed_by=$3 where id=$1", [paymentId, a.utr ?? null, by]);
    await audit(tx, s, { action: "upi_confirm", branchId: p.branch_id, entity: "payment", entityId: paymentId, approverId: by, reason: a.providerConfirmed ? "provider confirmation" : "manager UTR check" });
    return settleIfPaid(tx, s, p.order_id);
  });
}

async function settleIfPaid(tx: Db, s: Session, orderId: string) {
  const o = await q1(tx, "select * from orders where id=$1 for update", [orderId]);
  const paid = (await q1(tx, "select coalesce(sum(amount),0) v from payments where order_id=$1 and status='confirmed'", [orderId])).v;
  const pending = (await q1(tx, "select coalesce(sum(amount),0) v from payments where order_id=$1 and status='pending'", [orderId])).v;
  if (paid + 0.001 < o.total) { publish({ tenantId: s.tenantId, branchId: o.branch_id, type: "order", data: { id: orderId } }); return { order: o, paid, pending, due: r2(o.total - paid), settled: false }; }
  if (o.status === "paid") return { order: o, paid, pending, due: 0, settled: true };
  const tenant = await loadTenant(tx, o.tenant_id);
  const prev = o.status;
  await tx.query("update orders set status='paid', paid_at=now() where id=$1", [orderId]);
  await event(tx, o.tenant_id, orderId, s.userId, prev, "paid", `Paid ₹${o.total}`);
  await deductStock(tx, s, o);                                                     // AC-MNU-03 inside the settlement transaction
  if (o.customer_id) {
    const earned = pointsEarned(o.total, tenant.loyalty_earn_pct);
    await tx.query("update customers set points = points - $2 + $3, visits = visits + 1, total_spend = total_spend + $4 where id=$1", [o.customer_id, o.points_redeemed, earned, o.total]);
    if (o.points_redeemed) await tx.query("insert into points_ledger(tenant_id,customer_id,order_id,delta,kind) values($1,$2,$3,$4,'redeem')", [o.tenant_id, o.customer_id, orderId, -o.points_redeemed]);
    if (earned) await tx.query("insert into points_ledger(tenant_id,customer_id,order_id,delta,kind,expires_at) values($1,$2,$3,$4,'earn', now() + ($5 || ' days')::interval)", [o.tenant_id, o.customer_id, orderId, earned, String(tenant.loyalty_expiry_days)]);
  }
  if (o.table_id) await tx.query("update dining_tables set status='needs_cleaning' where id=$1", [o.table_id]);
  if (o.is_advance) await tx.query("update orders set advance_paid=$2 where id=$1", [orderId, o.total]);
  await audit(tx, s, { action: "order_paid", branchId: o.branch_id, entity: "order", entityId: orderId });
  publish({ tenantId: s.tenantId, branchId: o.branch_id, type: "order", data: { id: orderId } });
  if (o.table_id) publish({ tenantId: s.tenantId, branchId: o.branch_id, type: "table", data: { id: o.table_id } });
  return { order: await q1(tx, "select * from orders where id=$1", [orderId]), paid, pending, due: 0, settled: true };
}

/** Recipe to stock: one Masala Dosa reduces every ingredient by its recipe quantity (AC-MNU-03). */
export async function deductStock(tx: Db, s: Session, o: any) {
  const items = await tx.query("select * from order_items where order_id=$1 and not cancelled", [o.id]);
  const stores = await tx.query("select id, kind from stores where branch_id=$1 order by case kind when 'kitchen' then 0 else 1 end", [o.branch_id]);
  if (!stores.length) return;
  for (const it of items) {
    if (!it.recipe_id) continue;
    const r = await q1(tx, "select yield_qty, wastage_pct from recipes where id=$1", [it.recipe_id]);
    for (const l of await tx.query("select material_id, qty from recipe_lines where recipe_id=$1", [it.recipe_id]))
      await consume(tx, s.tenantId, stores, l.material_id, (l.qty / r.yield_qty) * (1 + r.wastage_pct / 100) * it.qty, "sale", "order", o.id, s.userId, `Sold ${it.name}`);
  }
}

/** Take stock out of the first store holding the material; FIFO over batches; never blocks a sale (BR-INV-01). */
export async function consume(tx: Db, tenantId: string, stores: any[], materialId: string, qty: number, kind: string, refType: string, refId: string, userId: string | null, reason: string, storeId?: string) {
  const sl = storeId
    ? await q1(tx, "select * from stock_levels where store_id=$1 and material_id=$2", [storeId, materialId])
    : (await tx.query("select * from stock_levels where material_id=$1 and store_id = any($2::uuid[])", [materialId, stores.map((x) => x.id)]))
        .sort((a, b) => stores.findIndex((x) => x.id === a.store_id) - stores.findIndex((x) => x.id === b.store_id))[0];
  const sid = sl?.store_id ?? storeId ?? stores[0].id;
  const cost = sl?.avg_cost ?? (await q1(tx, "select last_cost c from materials where id=$1", [materialId]))?.c ?? 0;
  if (!sl) await tx.query("insert into stock_levels(tenant_id,store_id,material_id,qty,avg_cost) values($1,$2,$3,0,$4) on conflict do nothing", [tenantId, sid, materialId, cost]);
  const q = Math.round(qty * 10000) / 10000;
  await tx.query("update stock_levels set qty = qty - $3 where store_id=$1 and material_id=$2", [sid, materialId, q]);
  await tx.query("insert into stock_moves(tenant_id,store_id,material_id,qty,unit_cost,kind,reason,ref_type,ref_id,by_user) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [tenantId, sid, materialId, -q, cost, kind, reason, refType, refId, userId]);
  let left = q;
  for (const b of await tx.query("select id, qty from stock_batches where store_id=$1 and material_id=$2 and qty>0 order by expiry nulls last, received_at", [sid, materialId])) {   // first in, first out
    if (left <= 0) break;
    const take = Math.min(b.qty, left); await tx.query("update stock_batches set qty=qty-$2 where id=$1", [b.id, take]); left -= take;
  }
  const after = await q1(tx, "select qty from stock_levels where store_id=$1 and material_id=$2", [sid, materialId]);
  if (after.qty < 0) await raise(tx, tenantId, (await q1(tx, "select branch_id from stores where id=$1", [sid])).branch_id, "stock_variance", "Stock went negative; check receipts and counts", `neg-${materialId}-${sid}`);
  return { storeId: sid, cost };
}

// ---- Cancel, void, refund --------------------------------------------------------------------------------
export async function cancelItem(db: Db, s: Session, orderId: string, itemId: string, a: { reason?: string; approvalPin?: string }) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "pos", "E", o.branch_id);
    need(!CLOSED.includes(o.status) && !o.bill_no, "A billed order cannot lose items. Cancel the bill or issue a credit note.", "order_billed");
    const it = await q1(tx, "select * from order_items where id=$1 and order_id=$2 for update", [itemId, orderId]);
    if (!it || it.cancelled) throw notFound("Item not found");
    let approver: string | null = null;
    if (it.kitchen_status !== "unsent") approver = await requireApproval(tx, s, o.branch_id, { kind: "post_kot_cancel" }, a.approvalPin, a.reason);   // BR-ORD-01
    const cooked = ["started", "ready", "served"].includes(it.kitchen_status);
    await tx.query("update order_items set cancelled=true, cancel_reason=$2, cancelled_after_cooking=$3 where id=$1", [itemId, a.reason ?? null, cooked]);
    if (cooked && it.recipe_id) {                                                                                            // BR-ORD-02 booked as wastage
      const r = await q1(tx, "select yield_qty, wastage_pct from recipes where id=$1", [it.recipe_id]);
      const stores = await tx.query("select id from stores where branch_id=$1 order by case kind when 'kitchen' then 0 else 1 end", [o.branch_id]);
      for (const l of await tx.query("select material_id, qty from recipe_lines where recipe_id=$1", [it.recipe_id]))
        await consume(tx, s.tenantId, stores, l.material_id, (l.qty / r.yield_qty) * (1 + r.wastage_pct / 100) * it.qty, "wastage", "order", orderId, s.userId, `Cancelled after cooking: ${it.name}`);
    }
    await recompute(tx, orderId);
    await event(tx, s.tenantId, orderId, s.userId, o.status, o.status, `Item cancelled: ${it.name} (${a.reason ?? "before it went to the kitchen"})`);
    await audit(tx, s, { action: "item_cancel", branchId: o.branch_id, entity: "order_item", entityId: itemId, reason: a.reason, approverId: approver });
    publish({ tenantId: s.tenantId, branchId: o.branch_id, type: "kot", data: { orderId, cancelledItem: itemId } });      // BR-KDS-02: struck through with an alert
    return { ok: true };
  });
}

/** Cancel an unpaid order. A paid bill cancelled the same day needs a manager (BR-POS-06); later it is a credit note. */
export async function cancelOrder(db: Db, s: Session, orderId: string, a: { reason: string; approvalPin?: string }) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "pos", "E", o.branch_id);
    need(a.reason?.trim().length >= 3, "Give a reason", "reason_required");
    need(!["cancelled", "refunded"].includes(o.status), "This order is already cancelled", "order_closed");
    const sameDay = o.business_date === businessDate(new Date());
    let approver: string | null = null;
    if (o.status === "paid") {
      need(sameDay, "A bill from an earlier day needs a credit note, not a cancel", "use_credit_note");
      approver = await requireApproval(tx, s, o.branch_id, { kind: "void", amount: o.total }, a.approvalPin, a.reason);
      await refundInternal(tx, s, o, o.total, a.reason, approver);
    } else if (o.bill_no || (await q1(tx, "select count(*)::int n from order_items where order_id=$1 and kitchen_status<>'unsent' and not cancelled", [orderId])).n) {
      approver = await requireApproval(tx, s, o.branch_id, { kind: "void", amount: o.total }, a.approvalPin, a.reason);
    }
    if (o.status !== "paid") {                                                    // BR-ORD-04 an advance leaves only as a recorded Collections refund
      const held = (await q1(tx, "select coalesce(sum(p.amount),0)::float - coalesce((select sum(r.amount) from refunds r where r.order_id=$1),0)::float v from payments p where p.order_id=$1 and p.status='confirmed' and p.advance", [orderId])).v;
      if (held > 0.009) {
        perm(s, "collections", "E", o.branch_id);
        approver = approver ?? await requireApproval(tx, s, o.branch_id, { kind: "refund", amount: held }, a.approvalPin, a.reason);
        await refundInternal(tx, s, o, r2(held), `Advance returned on cancellation: ${a.reason}`, approver);
      }
    }
    await tx.query("update orders set status='cancelled', cancel_reason=$2 where id=$1", [orderId, a.reason]);
    await tx.query("update payments set status='failed' where order_id=$1 and status='pending'", [orderId]);
    if (o.table_id && o.status !== "paid") await tx.query("update dining_tables set status='free', covers=null, seated_at=null where id=$1", [o.table_id]);
    await event(tx, s.tenantId, orderId, s.userId, o.status, "cancelled", `Cancelled: ${a.reason}`);
    await audit(tx, s, { action: "order_void", branchId: o.branch_id, entity: "order", entityId: orderId, reason: a.reason, approverId: approver, old: { total: o.total } });
    if (approver) await raise(tx, s.tenantId, o.branch_id, "void_over_limit", `Void of ₹${o.total} on ${o.bill_no ?? "an order"} approved`, `void-${orderId}`);      // AC-DSH-02
    publish({ tenantId: s.tenantId, branchId: o.branch_id, type: "order", data: { id: orderId } });
    return { ok: true };
  });
}

async function refundInternal(tx: Db, s: Session, o: any, amount: number, reason: string, approver: string) {
  let left = amount;
  for (const p of await tx.query("select * from payments where order_id=$1 and status='confirmed' order by at", [o.id])) {
    if (left <= 0) break;
    const already = (await q1(tx, "select coalesce(sum(amount),0) v from refunds where payment_id=$1", [p.id])).v;
    const take = Math.min(p.amount - already, left);
    if (take <= 0) continue;
    let shiftId: string | null = null;
    if (p.mode === "cash") {                                                      // BR-COL-03 cash refunds only within an open shift
      const sh = o.counter_id ? await q1(tx, "select id from shifts where counter_id=$1 and status='open'", [o.counter_id]) : null;
      if (!sh) throw conflict("A cash refund needs an open shift on this counter", "no_open_shift");
      shiftId = sh.id;
      await tx.query("insert into cash_movements(tenant_id,shift_id,kind,amount,reason,by_user) values($1,$2,'refund',$3,$4,$5)", [s.tenantId, shiftId, take, `Refund: ${reason}`, s.userId]);
    }
    await tx.query("insert into refunds(tenant_id,branch_id,order_id,payment_id,mode,amount,reason,shift_id,approved_by,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [s.tenantId, o.branch_id, o.id, p.id, p.mode, take, reason, shiftId, approver, s.userId]);
    left = r2(left - take);
  }
  need(left < 0.01, "Refund is more than was paid", "overrefund");
  if (o.customer_id) await tx.query("update customers set points = greatest(points - $2,0), total_spend = greatest(total_spend - $3,0) where id=$1", [o.customer_id, pointsEarned(amount, 1), amount]);
}

/** Refund to the original mode with approval; after the day it also issues a credit note (BR-COL-03, BR-POS-06). */
export async function refundOrder(db: Db, s: Session, orderId: string, a: { amount: number; reason: string; approvalPin?: string }) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "collections", "E", o.branch_id);
    need(o.status === "paid", "Only a paid bill can be refunded", "not_paid");
    need(a.amount > 0 && a.amount <= o.total, "Refund must be above zero and not more than the bill", "bad_amount");
    const approver = await requireApproval(tx, s, o.branch_id, { kind: "refund", amount: a.amount }, a.approvalPin, a.reason);
    await refundInternal(tx, s, o, a.amount, a.reason, approver);
    let creditNo: string | null = null;
    if (o.business_date !== businessDate(new Date())) {
      const n = (await q1(tx, "select count(*)::int n from credit_notes where branch_id=$1", [o.branch_id])).n + 1;
      creditNo = `CN/${o.bill_fy}/${String(n).padStart(4, "0")}`;
      await tx.query("insert into credit_notes(tenant_id,branch_id,order_id,no,amount,reason,approved_by) values($1,$2,$3,$4,$5,$6,$7)", [s.tenantId, o.branch_id, orderId, creditNo, a.amount, a.reason, approver]);
    }
    const full = a.amount >= o.total - 0.001;
    const refundedTotal = (await q1(tx, "select coalesce(sum(amount),0) v from refunds where order_id=$1", [orderId])).v;
    if (full || refundedTotal >= o.total - 0.001) await tx.query("update orders set status='refunded' where id=$1", [orderId]);
    await event(tx, s.tenantId, orderId, s.userId, o.status, full ? "refunded" : o.status, `Refund ₹${a.amount}: ${a.reason}${creditNo ? ` (credit note ${creditNo})` : ""}`);
    await audit(tx, s, { action: "refund", branchId: o.branch_id, entity: "order", entityId: orderId, reason: a.reason, approverId: approver, next: { amount: a.amount, creditNo } });
    return { ok: true, creditNo };
  });
}

// ---- Hold, recall, status, split, merge, transfer --------------------------------------------------------
export async function holdOrder(db: Db, s: Session, orderId: string, hold: boolean) {
  const o = await loadOrder(db, s, orderId);
  perm(s, "pos", "E", o.branch_id);
  need(!CLOSED.includes(o.status), "This order is closed", "order_closed");
  await db.query("update orders set held=$2 where id=$1", [orderId, hold]);
  await event(db, s.tenantId, orderId, s.userId, o.status, o.status, hold ? "Order held" : "Order recalled");
  return { ok: true };
}

/** A manager may step an order back with a reason (BR-ORD-03). */
export async function stepBack(db: Db, s: Session, orderId: string, to: string, a: { reason: string; approvalPin?: string }) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "orders", "A", o.branch_id);
    need(to in STATUS_RANK && o.status in STATUS_RANK && STATUS_RANK[to] < STATUS_RANK[o.status], "That is not an earlier status", "bad_status");
    need(o.status !== "paid", "A paid bill cannot move back", "order_closed");
    const approver = await requireApproval(tx, s, o.branch_id, { kind: "step_back" }, a.approvalPin, a.reason);
    await tx.query("update orders set status=$2 where id=$1", [orderId, to]);
    await event(tx, s.tenantId, orderId, s.userId, o.status, to, `Stepped back: ${a.reason}`);
    await audit(tx, s, { action: "status_step_back", branchId: o.branch_id, entity: "order", entityId: orderId, reason: a.reason, approverId: approver, old: { status: o.status }, next: { status: to } });
    return { ok: true };
  });
}

/** Split a bill by item into a new order (each part is paid separately). */
export async function splitByItems(db: Db, s: Session, orderId: string, itemIds: string[]) {
  return db.tx(async (tx) => {
    const o = await loadOrder(tx, s, orderId);
    perm(s, "pos", "E", o.branch_id);
    need(!o.bill_no && !CLOSED.includes(o.status), "Split before the bill is generated", "order_billed");
    const all = await tx.query("select id from order_items where order_id=$1 and not cancelled", [orderId]);
    need(itemIds.length > 0 && itemIds.length < all.length, "Pick some, but not all, items to split off", "bad_split");
    const child = (await tx.query("insert into orders(tenant_id,branch_id,counter_id,shift_id,device_id,channel,table_id,customer_id,covers,cashier_id,business_date,price_list_id,status,notes) select tenant_id,branch_id,counter_id,shift_id,device_id,channel,table_id,customer_id,covers,cashier_id,business_date,price_list_id,status,'Split from bill of table' from orders where id=$1 returning id", [orderId]))[0];
    await tx.query("update order_items set order_id=$1 where order_id=$2 and id = any($3::uuid[])", [child.id, orderId, itemIds]);
    await recompute(tx, orderId); await recompute(tx, child.id);
    await event(tx, s.tenantId, orderId, s.userId, o.status, o.status, `Split ${itemIds.length} item(s) into a new bill`);
    await event(tx, s.tenantId, child.id, s.userId, null, o.status, "Created by split");
    return { newOrderId: child.id };
  });
}

/** Equal split: the shares are then taken as separate payments. */
export function equalShares(total: number, n: number) {
  need(n >= 2 && n <= 20, "Split between 2 and 20 guests", "bad_split");
  const base = Math.floor((total / n) * 100) / 100;
  const shares = Array.from({ length: n }, () => base);
  shares[n - 1] = r2(total - base * (n - 1));
  return shares;
}

/** Merge tables: orders combine into one bill, every KOT is kept (AC-FLR-02, BR-FLR-03). */
export async function mergeTables(db: Db, s: Session, fromTableId: string, intoTableId: string) {
  return db.tx(async (tx) => {
    need(fromTableId !== intoTableId, "Pick two different tables");
    const a = await q1(tx, "select * from dining_tables where id=$1 and tenant_id=$2 for update", [fromTableId, s.tenantId]);
    const b = await q1(tx, "select * from dining_tables where id=$1 and tenant_id=$2 for update", [intoTableId, s.tenantId]);
    need(a && b && a.branch_id === b.branch_id, "Tables must be in the same branch", "bad_tables");
    perm(s, "floor", "E", a.branch_id);
    const oa = await q1(tx, "select * from orders where table_id=$1 and status not in ('paid','cancelled','refunded') for update", [a.id]);
    const ob = await q1(tx, "select * from orders where table_id=$1 and status not in ('paid','cancelled','refunded') for update", [b.id]);
    need(oa && ob, "Both tables need an open order to merge", "no_order");
    need(!oa.bill_no && !ob.bill_no, "Merge before the bill is printed", "order_billed");
    await tx.query("update order_items set order_id=$2 where order_id=$1", [oa.id, ob.id]);
    await tx.query("update kots set order_id=$2 where order_id=$1", [oa.id, ob.id]);
    await tx.query("update orders set status='cancelled', cancel_reason='Merged into table '||$2 where id=$1", [oa.id, b.name]);
    await tx.query("update dining_tables set status='free', covers=null, seated_at=null where id=$1", [a.id]);
    await tx.query("update dining_tables set covers = coalesce(covers,0) + coalesce($2,0) where id=$1", [b.id, a.covers]);
    await recompute(tx, ob.id);
    await event(tx, s.tenantId, ob.id, s.userId, ob.status, ob.status, `Merged with table ${a.name}`);
    await audit(tx, s, { action: "table_merge", branchId: a.branch_id, entity: "table", entityId: b.id, old: { from: a.name }, next: { into: b.name } });   // BR-FLR-03
    publish({ tenantId: s.tenantId, branchId: a.branch_id, type: "table", data: {} });
    return { orderId: ob.id };
  });
}

export async function transferTable(db: Db, s: Session, fromTableId: string, toTableId: string) {
  return db.tx(async (tx) => {
    const a = await q1(tx, "select * from dining_tables where id=$1 and tenant_id=$2 for update", [fromTableId, s.tenantId]);
    const b = await q1(tx, "select * from dining_tables where id=$1 and tenant_id=$2 for update", [toTableId, s.tenantId]);
    need(a && b && a.branch_id === b.branch_id, "Tables must be in the same branch", "bad_tables");
    perm(s, "floor", "E", a.branch_id);
    need(b.status === "free", "The destination table must be free", "table_busy");
    await tx.query("update orders set table_id=$2 where table_id=$1 and status not in ('paid','cancelled','refunded')", [a.id, b.id]);
    await tx.query("update dining_tables set status=$2, covers=$3, seated_at=$4, captain_id=$5 where id=$1", [b.id, a.status, a.covers, a.seated_at, a.captain_id]);
    await tx.query("update dining_tables set status='free', covers=null, seated_at=null, captain_id=null where id=$1", [a.id]);
    await audit(tx, s, { action: "table_transfer", branchId: a.branch_id, entity: "table", entityId: b.id, old: { from: a.name }, next: { to: b.name } });
    publish({ tenantId: s.tenantId, branchId: a.branch_id, type: "table", data: {} });
    return { ok: true };
  });
}

export async function moveItems(db: Db, s: Session, fromOrderId: string, toOrderId: string, itemIds: string[]) {
  return db.tx(async (tx) => {
    const a = await loadOrder(tx, s, fromOrderId); const b = await loadOrder(tx, s, toOrderId);
    perm(s, "floor", "E", a.branch_id);
    need(a.branch_id === b.branch_id && !a.bill_no && !b.bill_no, "Items can move only between unbilled orders in one branch", "bad_move");
    await tx.query("update order_items set order_id=$2 where order_id=$1 and id = any($3::uuid[])", [a.id, b.id, itemIds]);
    await recompute(tx, a.id); await recompute(tx, b.id);
    await audit(tx, s, { action: "items_moved", branchId: a.branch_id, entity: "order", entityId: b.id, old: { from: a.id }, next: { items: itemIds } });
    return { ok: true };
  });
}
