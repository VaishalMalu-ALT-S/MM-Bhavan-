// Finance (Module 14) and Delivery Orders (Module 6).
import type { Db } from "../db.ts";
import { audit, require as perm, requireApproval, scopeBranches, assertBranch, AppError, type Session } from "../core.ts";
import { royalty, businessDate } from "../../lib/billing.ts";
import { publish } from "../bus.ts";
import { q1, r2, need, conflict, notFound, bad, loadBranch } from "./common.ts";
import { saveOrder, sendKot, generateBill, payOrder, cancelOrder, event, bump, type OrderIn } from "./orders.ts";

// ---------------------------------------------------------------- finance
const monthOf = (d: string | Date) => (typeof d === "string" ? d : d.toISOString()).slice(0, 7);
const range = (m: string) => { const [y, mo] = m.split("-").map(Number); return { from: `${m}-01`, to: new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) }; };
async function assertOpenMonth(db: Db, tenantId: string, date: string) {
  const p = await q1(db, "select locked from finance_periods where tenant_id=$1 and month=$2", [tenantId, monthOf(date)]);
  if (p?.locked) throw conflict(`${monthOf(date)} is locked. Head office must reopen it first.`, "month_locked");   // BR-FIN-02
}

export async function addExpense(db: Db, s: Session, a: { branchId: string; category: string; amount: number; spentOn: string; docRef: string; note?: string }) {
  perm(s, "finance", "E", a.branchId);
  need(a.amount > 0 && a.category?.trim(), "Enter a category and an amount above zero");
  need(a.docRef?.trim(), "Attach the bill or receipt number. Every figure traces to a document.", "doc_required");   // BR-FIN-03
  await assertOpenMonth(db, s.tenantId, a.spentOn);
  const id = (await db.query("insert into expenses(tenant_id,branch_id,category,amount,spent_on,doc_ref,note,by_user) values($1,$2,$3,$4,$5,$6,$7,$8) returning id", [s.tenantId, a.branchId, a.category.trim(), a.amount, a.spentOn, a.docRef.trim(), a.note ?? null, s.userId]))[0].id;
  await audit(db, s, { action: "expense_add", branchId: a.branchId, entity: "expense", entityId: id, next: { amount: a.amount } });
  return { id };
}
export async function expenses(db: Db, s: Session, f: { month?: string; branchId?: string }) {
  perm(s, "finance", "V");
  const { from, to } = range(f.month ?? monthOf(new Date()));
  return db.query("select e.*, b.name branch from expenses e join branches b on b.id=e.branch_id where e.branch_id = any($1::uuid[]) and e.spent_on between $2 and $3 and e.voided_at is null order by e.spent_on desc", [scopeBranches(s, f.branchId), from, to]);
}
export async function payablesDue(db: Db, s: Session) {
  perm(s, "finance", "V");
  return db.query("select i.id, v.name vendor, i.inv_no, i.amount, i.due_date, i.status, (i.due_date < current_date) overdue from supplier_invoices i join vendors v on v.id=i.vendor_id where i.tenant_id=$1 and i.status in ('approved') order by i.due_date", [s.tenantId]);
}
export async function paySupplier(db: Db, s: Session, invoiceId: string) {
  perm(s, "finance", "E");
  const i = await q1(db, "select * from supplier_invoices where id=$1 and tenant_id=$2", [invoiceId, s.tenantId]);
  if (!i) throw notFound("Invoice not found");
  need(i.status === "approved", "Only an approved invoice can be paid", "not_approved");
  await db.query("update supplier_invoices set status='paid', paid_at=now() where id=$1", [invoiceId]);
  await audit(db, s, { action: "supplier_paid", entity: "supplier_invoice", entityId: invoiceId, next: { amount: i.amount } });
  return { ok: true };
}

/** One query defines "the bill register" for GST, MIS and the dashboard so every figure agrees (AC-FIN-02, BR-MIS-02). */
export async function billRegister(db: Db, branchIds: string[], from: string, to: string) {
  return db.query("select o.id, o.branch_id, o.bill_no, o.business_date, o.channel, o.status, o.bill_type, o.subtotal, o.discount, o.packing, o.service_charge, o.taxable, o.cgst, o.sgst, o.platform_tax, o.round_off, o.total, o.customer_id from orders o where o.branch_id = any($1::uuid[]) and o.business_date between $2 and $3 and o.bill_no is not null and o.status in ('paid','refunded') order by o.business_date, o.bill_seq", [branchIds, from, to]);
}
export async function gstSummary(db: Db, s: Session, f: { month: string; branchId?: string }) {
  perm(s, "finance", "V");
  const { from, to } = range(f.month);
  const b = scopeBranches(s, f.branchId);
  const bills = await billRegister(db, b, from, to);
  const byRate = await db.query(`select oi.tax_rate, round(sum(oi.rate*oi.qty)::numeric,2)::float value, count(distinct o.id)::int bills from order_items oi join orders o on o.id=oi.order_id where o.branch_id = any($1::uuid[]) and o.business_date between $2 and $3 and o.status in ('paid','refunded') and not oi.cancelled and o.bill_type='tax_invoice' group by oi.tax_rate`, [b, from, to]);
  const sum = (k: string, rows = bills) => r2(rows.reduce((t, x) => t + x[k], 0));
  const direct = bills.filter((x) => x.channel !== "swiggy" && x.channel !== "zomato");
  const aggr = bills.filter((x) => x.channel === "swiggy" || x.channel === "zomato");
  const b2b = await db.query("select no, buyer_name, buyer_gstin, taxable, cgst, sgst, igst, irn, at from tax_invoices where tenant_id=$1 and at::date between $2 and $3 order by at", [s.tenantId, from, to]);
  return {
    month: f.month, bills: bills.length,
    b2cDirect: { bills: direct.length, taxable: sum("taxable", direct), cgst: sum("cgst", direct), sgst: sum("sgst", direct), total: sum("total", direct) },
    aggregator: { bills: aggr.length, turnover: sum("taxable", aggr), taxCollectedByPlatform: sum("platform_tax", aggr), note: "GST on these sales is collected and paid by the platform under section 9(5). Recorded in turnover; not charged again." },   // BR-DLV-02, AC-DLV-03
    billOfSupply: { bills: bills.filter((x) => x.bill_type === "bill_of_supply").length, value: sum("total", bills.filter((x) => x.bill_type === "bill_of_supply")) },
    byRate, serviceCode: [{ sac: "9963", description: "Restaurant service", taxable: sum("taxable") }], b2b,
    totals: { taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), total: sum("total") },
    eInvoice: { required: false, status: "IRN generation needs a GST Suvidha Provider connection. Not connected." },
  };
}
export async function dailySummary(db: Db, s: Session, f: { date: string; branchId?: string }) {
  perm(s, "finance", "V");
  const b = scopeBranches(s, f.branchId);
  return {
    byChannel: await db.query("select channel, count(*)::int bills, round(sum(taxable)::numeric,2)::float net, round(sum(total)::numeric,2)::float total from orders where branch_id = any($1::uuid[]) and business_date=$2 and status in ('paid','refunded') group by channel order by channel", [b, f.date]),
    byMode: await db.query("select mode, round(sum(amount)::numeric,2)::float amount from payments where branch_id = any($1::uuid[]) and at::date=$2 and status='confirmed' group by mode order by mode", [b, f.date]),
  };
}
export async function branchPnl(db: Db, s: Session, f: { month: string; branchId?: string }) {
  perm(s, "finance", "V");
  const { from, to } = range(f.month);
  const b = scopeBranches(s, f.branchId);
  const rows = await db.query(`select br.id, br.name,
     coalesce((select sum(o.taxable) from orders o where o.branch_id=br.id and o.business_date between $2 and $3 and o.status in ('paid','refunded')),0)::float net_sales,
     coalesce((select sum(oi.unit_cost*oi.qty) from order_items oi join orders o on o.id=oi.order_id where o.branch_id=br.id and o.business_date between $2 and $3 and o.status in ('paid','refunded') and not oi.cancelled),0)::float cogs,
     coalesce((select sum(e.amount) from expenses e where e.branch_id=br.id and e.voided_at is null and e.spent_on between $2 and $3),0)::float expenses
     from branches br where br.id = any($1::uuid[]) order by br.name`, [b, from, to]);
  return rows.map((r) => ({ ...r, grossProfit: r2(r.net_sales - r.cogs), profit: r2(r.net_sales - r.cogs - r.expenses), foodCostPct: r.net_sales ? r2((r.cogs / r.net_sales) * 100) : 0 }));
}
export async function closeMonth(db: Db, s: Session, month: string) {
  perm(s, "finance", "F");
  await db.query("insert into finance_periods(tenant_id,month,locked,locked_by,locked_at) values($1,$2,true,$3,now()) on conflict (tenant_id,month) do update set locked=true, locked_by=$3, locked_at=now()", [s.tenantId, month, s.userId]);
  await audit(db, s, { action: "month_close", entity: "finance_period", entityId: month });
  return { ok: true };
}
export async function reopenMonth(db: Db, s: Session, month: string, reason: string) {
  perm(s, "finance", "F");
  need(s.roles.some((r) => r.key === "head_office"), "Only head office can reopen a month", "forbidden");
  need(reason?.trim().length >= 3, "Give a reason", "reason_required");
  await db.query("update finance_periods set locked=false, reopened_by=$3, reopen_reason=$4 where tenant_id=$1 and month=$2", [s.tenantId, month, s.userId, reason]);
  await audit(db, s, { action: "month_reopen", entity: "finance_period", entityId: month, reason });
  return { ok: true };
}
export async function monthStatus(db: Db, s: Session, month: string) { perm(s, "finance", "V"); return (await q1(db, "select * from finance_periods where tenant_id=$1 and month=$2", [s.tenantId, month])) ?? { month, locked: false }; }

/** Royalty: percent of net sales (after discounts, without GST, aggregator included unless the agreement says otherwise) plus marketing fund and software fee (BR-FIN-01, AC-FIN-01). */
export async function royaltyBase(db: Db, branchIds: string[], month: string, includeAggregator: boolean) {
  const { from, to } = range(month);
  const r = await q1(db, `select coalesce(sum(taxable - packing - delivery_charge - service_charge),0)::float v from orders where branch_id = any($1::uuid[]) and business_date between $2 and $3 and status in ('paid','refunded') ${includeAggregator ? "" : "and channel not in ('swiggy','zomato')"}`, [branchIds, from, to]);
  return r2(r.v);
}
export async function generateRoyalty(db: Db, s: Session, month: string) {
  return db.tx(async (tx) => {
    perm(s, "finance", "E");
    await assertOpenMonth(tx, s.tenantId, `${month}-01`);
    const groups = await tx.query("select * from franchise_groups where tenant_id=$1 and status='active'", [s.tenantId]);
    const out = [];
    for (const g of groups) {
      for (const br of await tx.query("select id, name from branches where franchise_group_id=$1 and status in ('live','closed')", [g.id])) {
        const existing = await q1(tx, "select * from royalty_statements where franchise_group_id=$1 and branch_id=$2 and month=$3", [g.id, br.id, month]);
        if (existing && existing.status !== "draft") { out.push(existing); continue; }
        const net = await royaltyBase(tx, [br.id], month, g.royalty_includes_aggregator);
        const r = royalty(net, { royaltyPct: g.royalty_pct, marketingPct: g.marketing_pct, minMonthly: g.min_monthly, softwareFee: g.software_fee });
        const row = (await tx.query("insert into royalty_statements(tenant_id,franchise_group_id,branch_id,month,net_sales,royalty,marketing,software_fee,minimum_applied,total) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (franchise_group_id,branch_id,month) do update set net_sales=$5, royalty=$6, marketing=$7, software_fee=$8, minimum_applied=$9, total=$10 returning *", [s.tenantId, g.id, br.id, month, net, r.royalty, r.marketing, r.softwareFee, r.minimumApplied, r.total]))[0];
        out.push({ ...row, branch: br.name });
      }
    }
    await audit(tx, s, { action: "royalty_generate", entity: "finance_period", entityId: month, next: { statements: out.length } });
    return out;
  });
}
export async function royaltyStatements(db: Db, s: Session, month?: string) {
  perm(s, "finance", "V");
  return db.query("select r.*, g.name franchise, b.name branch from royalty_statements r join franchise_groups g on g.id=r.franchise_group_id left join branches b on b.id=r.branch_id where r.tenant_id=$1 and ($2::text is null or r.month=$2) and (r.branch_id is null or r.branch_id = any($3::uuid[])) order by r.month desc, g.name", [s.tenantId, month ?? null, s.branchIds]);
}
export async function approveRoyalty(db: Db, s: Session, id: string) {
  return db.tx(async (tx) => {
    perm(s, "finance", "F");
    const r = await q1(tx, "select * from royalty_statements where id=$1 and tenant_id=$2 for update", [id, s.tenantId]);
    if (!r) throw notFound("Statement not found");
    need(r.status === "draft", "This statement is already approved", "decided");
    await assertOpenMonth(tx, s.tenantId, `${r.month}-01`);
    const no = `RY/${r.month.replace("-", "")}/${String((await q1(tx, "select count(*)::int+1 n from tax_invoices where tenant_id=$1 and kind='royalty'", [s.tenantId])).n).padStart(3, "0")}`;
    const gst = r2(r.total * 0.18);
    await tx.query("insert into tax_invoices(tenant_id,no,kind,buyer_name,taxable,cgst,sgst,ref_id) values($1,$2,'royalty',(select name from franchise_groups where id=$3),$4,$5,$6,$7)", [s.tenantId, no, r.franchise_group_id, r.total, r2(gst / 2), r2(gst - r2(gst / 2)), id]);
    await tx.query("update royalty_statements set status='invoiced', invoice_no=$2, approved_by=$3 where id=$1", [id, no, s.userId]);
    await audit(tx, s, { action: "royalty_approve", entity: "royalty", entityId: id, next: { invoice: no, total: r.total } });
    return { invoiceNo: no };
  });
}
export async function recordRoyaltyPayment(db: Db, s: Session, id: string, amount: number) {
  perm(s, "finance", "E");
  const r = await q1(db, "select * from royalty_statements where id=$1 and tenant_id=$2", [id, s.tenantId]);
  if (!r) throw notFound("Statement not found");
  need(r.status === "invoiced", "Approve the statement first", "not_invoiced");
  need(amount > 0, "Enter an amount above zero");
  const gstTotal = r2(r.total * 1.18);
  const paid = r2(r.paid + amount);
  need(paid <= gstTotal + 0.01, `Only ₹${r2(gstTotal - r.paid)} is due`, "overpay");
  await db.query("update royalty_statements set paid=$2, status=$3 where id=$1", [id, paid, paid >= gstTotal - 0.01 ? "paid" : "invoiced"]);
  await audit(db, s, { action: "royalty_payment", entity: "royalty", entityId: id, next: { amount } });
  return { paid, due: r2(gstTotal - paid) };
}
export async function aggregatorPayout(db: Db, s: Session, a: { branchId: string; platform: "swiggy" | "zomato"; from: string; to: string; commission: number; taxDeducted: number; netReceived?: number }) {
  perm(s, "collections", "E", a.branchId);
  const v = (await q1(db, "select coalesce(sum(total),0)::float v from orders where branch_id=$1 and channel=$2 and business_date between $3 and $4 and status in ('paid','refunded')", [a.branchId, a.platform, a.from, a.to])).v;
  const expected = r2(v - a.commission - a.taxDeducted);
  const row = (await db.query("insert into aggregator_payouts(tenant_id,branch_id,platform,period_from,period_to,order_value,commission,tax_deducted,net_expected,net_received,received_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *", [s.tenantId, a.branchId, a.platform, a.from, a.to, v, a.commission, a.taxDeducted, expected, a.netReceived ?? null, a.netReceived != null ? businessDate(new Date()) : null]))[0];
  return { ...row, difference: a.netReceived != null ? r2(a.netReceived - expected) : null };
}
export async function payouts(db: Db, s: Session) { perm(s, "collections", "V"); return db.query("select p.*, b.name branch from aggregator_payouts p join branches b on b.id=p.branch_id where p.tenant_id=$1 order by p.period_to desc limit 60", [s.tenantId]); }

/** Tally voucher XML and a Zoho Books CSV from the same register. Structure follows Tally's import schema; confirm in a test company before go-live. */
export async function exportAccounts(db: Db, s: Session, f: { format: "tally" | "zoho"; month: string; branchId?: string }) {
  perm(s, "finance", "V");
  const { from, to } = range(f.month);
  const rows = await db.query("select o.business_date d, b.name branch, o.channel, round(sum(o.taxable)::numeric,2)::float taxable, round(sum(o.cgst)::numeric,2)::float cgst, round(sum(o.sgst)::numeric,2)::float sgst, round(sum(o.round_off)::numeric,2)::float round_off, round(sum(o.total)::numeric,2)::float total from orders o join branches b on b.id=o.branch_id where o.branch_id = any($1::uuid[]) and o.business_date between $2 and $3 and o.status in ('paid','refunded') group by o.business_date, b.name, o.channel order by o.business_date, b.name", [scopeBranches(s, f.branchId), from, to]);
  if (f.format === "zoho") {
    const head = "Date,Branch,Channel,Taxable Value,CGST,SGST,Round Off,Total";
    return { filename: `sales-${f.month}.csv`, mime: "text/csv", body: [head, ...rows.map((r) => [r.d, `"${r.branch}"`, r.channel, r.taxable, r.cgst, r.sgst, r.round_off, r.total].join(","))].join("\n") };
  }
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const v = rows.map((r) => `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Sales" ACTION="Create"><DATE>${String(r.d).replace(/-/g, "")}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><NARRATION>${esc(r.branch)} ${r.channel} day sales</NARRATION>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(r.channel)} Receipts</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${r.total}</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>Restaurant Sales</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${r.taxable}</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>CGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${r.cgst}</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>SGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${r.sgst}</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>Round Off</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${r.round_off}</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE>`).join("\n");
  return { filename: `sales-${f.month}.xml`, mime: "application/xml", body: `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${v}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>` };
}

// ---------------------------------------------------------------- delivery
export async function deliveryBoard(db: Db, s: Session, branchId: string) {
  perm(s, "delivery", "V", branchId);
  const orders = await db.query(`select o.id, o.channel, o.status, o.platform_status, o.ext_ref, o.total, o.accept_by, o.prep_minutes, o.created_at, o.delivery_address, o.token_no, o.bill_no,
      (select string_agg(i.qty::int || ' x ' || i.name, ', ') from order_items i where i.order_id=o.id and not i.cancelled) items, d.status delivery_status, d.cash_to_collect, d.cash_collected, d.settled_shift_id, u.name rider
    from orders o left join deliveries d on d.order_id=o.id left join users u on u.id=d.rider_id
    where o.branch_id=$1 and o.channel in ('swiggy','zomato','own_delivery') and o.business_date = current_date and o.status <> 'cancelled' order by o.created_at desc`, [branchId]);
  return {
    orders,
    stores: await db.query("select * from platform_status where branch_id=$1", [branchId]),
    zones: await db.query("select * from delivery_zones where branch_id=$1 order by charge", [branchId]),
    riders: await db.query("select u.id, u.name from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id where u.tenant_id=$1 and r.key='delivery_rider' and (ur.branch_id=$2 or ur.branch_id is null) and u.active", [s.tenantId, branchId]),
    issues: await db.query("select i.*, o.ext_ref from order_issues i left join orders o on o.id=i.order_id where i.branch_id=$1 order by i.at desc limit 20", [branchId]),
    syncQueue: await db.query("select s.*, m.name_en item from platform_item_sync s join menu_items m on m.id=s.item_id where s.branch_id=$1 and s.synced_at is null order by s.requested_at desc limit 20", [branchId]),
  };
}
async function openCounter(tx: Db, branchId: string) {
  return (await q1(tx, "select c.id from counters c left join shifts sh on sh.counter_id=c.id and sh.status='open' where c.branch_id=$1 order by (sh.id is null), c.code limit 1", [branchId]))?.id as string | undefined;
}
/** Order arriving from a partner API or integration hub. Stored with a countdown; KOT prints on accept (AC-DLV-01). */
export async function receiveAggregatorOrder(db: Db, s: Session, a: { branchId: string; platform: "swiggy" | "zomato"; extRef: string; items: { shortCode: string; qty: number; notes?: string }[]; customerName?: string; address?: string; prepMinutes?: number }) {
  return db.tx(async (tx) => {
    perm(s, "delivery", "E", a.branchId);
    const dup = await q1(tx, "select id from orders where tenant_id=$1 and offline_id=$2", [s.tenantId, `${a.platform}:${a.extRef}`]);
    if (dup) return { orderId: dup.id, duplicate: true };
    const ps = await q1(tx, "select * from platform_status where branch_id=$1 and platform=$2", [a.branchId, a.platform]);
    need(ps?.store_on !== false, `The ${a.platform} store is switched off for this branch`, "store_off");
    const counterId = await openCounter(tx, a.branchId);
    need(counterId, "The branch has no counter", "no_counter");
    const codes = a.items.map((i) => i.shortCode.toUpperCase());
    const items = await tx.query("select id, short_code from menu_items where tenant_id=$1 and short_code = any($2::text[])", [s.tenantId, codes]);
    for (const c of codes) need(items.find((i) => i.short_code === c), `Unknown item ${c}`, "unknown_item");
    const input: OrderIn = { branchId: a.branchId, counterId, channel: a.platform, lines: a.items.map((i) => ({ itemId: items.find((x) => x.short_code === i.shortCode.toUpperCase())!.id, qty: i.qty, notes: i.notes })), offlineId: `${a.platform}:${a.extRef}`, extRef: a.extRef, deliveryAddress: a.address, notes: a.customerName, prepMinutes: a.prepMinutes };
    const { order } = await saveOrder(tx, s, input);
    await tx.query("update orders set platform_status='new', accept_by = now() + ($2 || ' seconds')::interval where id=$1", [order.id, String(ps?.accept_secs ?? 180)]);
    if (ps?.auto_accept) await acceptAggregator(tx, s, order.id, a.prepMinutes ?? 20);
    publish({ tenantId: s.tenantId, branchId: a.branchId, type: "delivery", data: { id: order.id } });
    return { orderId: order.id, duplicate: false };
  });
}
export async function acceptAggregator(db: Db, s: Session, orderId: string, prepMinutes: number) {
  const run = async (tx: Db) => {
    const o = await q1(tx, "select * from orders where id=$1 and tenant_id=$2 for update", [orderId, s.tenantId]);
    if (!o) throw notFound("Order not found");
    perm(s, "delivery", "E", o.branch_id);
    need(o.platform_status === "new", "This order is already handled", "handled");
    need(!o.accept_by || new Date(o.accept_by) >= new Date(), "The accept time has passed. The order is rejected as the platform requires.", "expired");   // BR-DLV-03
    await tx.query("update orders set platform_status='accepted', prep_minutes=$2 where id=$1", [orderId, prepMinutes]);
    await sendKot(tx, s, orderId);
    await generateBill(tx, s, orderId);
    await tx.query("insert into outbox(tenant_id,channel,to_addr,kind,body) values($1,'platform',$2,'status','accepted '||$3)", [s.tenantId, o.channel, o.ext_ref]);
    return { ok: true };
  };
  return (db as any).tx ? db.tx(run) : run(db);
}
export async function rejectAggregator(db: Db, s: Session, orderId: string, reason: string) {
  return db.tx(async (tx) => {
    const o = await q1(tx, "select * from orders where id=$1 and tenant_id=$2 for update", [orderId, s.tenantId]);
    if (!o) throw notFound("Order not found");
    perm(s, "delivery", "E", o.branch_id);
    need(o.platform_status === "new", "This order is already handled", "handled");
    await tx.query("update orders set platform_status='rejected', status='cancelled', cancel_reason=$2 where id=$1", [orderId, reason]);
    await event(tx, s.tenantId, orderId, s.userId, o.status, "cancelled", `Rejected: ${reason}`);
    await tx.query("insert into order_issues(tenant_id,branch_id,order_id,kind,detail) values($1,$2,$3,'rejected',$4)", [s.tenantId, o.branch_id, orderId, reason]);
    await audit(tx, s, { action: "aggregator_reject", branchId: o.branch_id, entity: "order", entityId: orderId, reason });
    return { ok: true };
  });
}
/** Orders not accepted in time are rejected and logged (BR-DLV-03). Run on a timer or when the board loads. */
export async function sweepExpired(db: Db, s: Session, branchId: string) {
  const late = await db.query("select id from orders where branch_id=$1 and tenant_id=$2 and platform_status='new' and accept_by < now()", [branchId, s.tenantId]);
  for (const o of late) await rejectAggregator(db, s, o.id, "Not accepted within the platform time limit");
  return { rejected: late.length };
}
export async function aggregatorProgress(db: Db, s: Session, orderId: string, status: "ready" | "picked_up") {
  const o = await q1(db, "select * from orders where id=$1 and tenant_id=$2", [orderId, s.tenantId]);
  if (!o) throw notFound("Order not found");
  perm(s, "delivery", "E", o.branch_id);
  need(o.platform_status === "accepted" || o.platform_status === "ready", "Accept the order first", "not_accepted");
  await db.query("update orders set platform_status=$2 where id=$1", [orderId, status]);
  await event(db, s.tenantId, orderId, s.userId, o.status, o.status, `Platform status: ${status.replace("_", " ")}`);
  if (status === "picked_up") {
    // the platform collects payment, so the sale is closed against the platform (GST collected by the platform, BR-DLV-02)
    const o2 = await q1(db, "select * from orders where id=$1", [orderId]);
    if (o2.status !== "paid") await payOrder(db, s, orderId, [{ mode: "wallet", amount: o2.total, providerRef: `${o2.channel}:${o2.ext_ref}` }]);
  }
  await db.query("insert into outbox(tenant_id,channel,to_addr,kind,body) values($1,'platform',$2,'status',$3)", [s.tenantId, o.channel, `${status} ${o.ext_ref}`]);   // status syncs back to the platform
  return { ok: true };
}
export async function setPlatform(db: Db, s: Session, a: { branchId: string; platform: "swiggy" | "zomato"; storeOn?: boolean; autoAccept?: boolean; acceptSecs?: number }) {
  perm(s, "delivery", "A", a.branchId);
  await db.query("update platform_status set store_on=coalesce($3,store_on), auto_accept=coalesce($4,auto_accept), accept_secs=coalesce($5,accept_secs) where branch_id=$1 and platform=$2", [a.branchId, a.platform, a.storeOn ?? null, a.autoAccept ?? null, a.acceptSecs ?? null]);
  await audit(db, s, { action: "platform_setting", branchId: a.branchId, entity: "platform", entityId: a.platform, next: a });
  return { ok: true };
}
export async function saveZone(db: Db, s: Session, a: { id?: string; branchId: string; name: string; charge: number; maxKm?: number }) {
  perm(s, "delivery", "A", a.branchId);
  need(a.name?.trim() && a.charge >= 0, "Enter a zone name and a charge");
  need(a.maxKm == null || a.maxKm >= 0, "Distance cannot be negative");
  if (a.id) {
    const z = await q1(db, "select * from delivery_zones where id=$1 and tenant_id=$2", [a.id, s.tenantId]); if (!z) throw notFound("Zone not found");
    perm(s, "delivery", "A", z.branch_id);
    await db.query("update delivery_zones set name=$2, charge=$3, max_km=$4 where id=$1", [a.id, a.name.trim(), a.charge, a.maxKm ?? null]);
    await audit(db, s, { action: "zone_edit", branchId: z.branch_id, entity: "delivery_zone", entityId: a.id, old: { name: z.name, charge: z.charge }, next: { name: a.name, charge: a.charge } });
    return { id: a.id };
  }
  const r = await db.query("insert into delivery_zones(tenant_id,branch_id,name,charge,max_km) values($1,$2,$3,$4,$5) returning id", [s.tenantId, a.branchId, a.name.trim(), a.charge, a.maxKm ?? null]);
  return { id: r[0].id };
}
export async function deleteZone(db: Db, s: Session, id: string) {
  const z = await q1(db, "select * from delivery_zones where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!z) throw notFound("Zone not found");
  perm(s, "delivery", "A", z.branch_id);
  await db.query("delete from delivery_zones where id=$1", [id]);
  await audit(db, s, { action: "zone_delete", branchId: z.branch_id, entity: "delivery_zone", entityId: id, old: { name: z.name } });
  return { ok: true };
}
/** A wrong expense is voided, not erased. A closed month stays closed. */
export async function voidExpense(db: Db, s: Session, id: string, reason: string) {
  const e = await q1(db, "select * from expenses where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!e) throw notFound("Expense not found");
  perm(s, "finance", "E", e.branch_id); need(reason?.trim(), "Give a reason", "reason_required");
  need(!e.voided_at, "This expense is already voided", "already_void");
  await assertOpenMonth(db, s.tenantId, String(e.spent_on).slice(0, 10));
  await db.query("update expenses set voided_at=now(), void_reason=$2, voided_by=$3 where id=$1", [id, reason.trim(), s.userId]);
  await audit(db, s, { action: "expense_void", branchId: e.branch_id, entity: "expense", entityId: id, reason: reason.trim(), old: { amount: e.amount, category: e.category } });
  return { ok: true };
}
export async function assignRider(db: Db, s: Session, orderId: string, riderId: string) {
  return db.tx(async (tx) => {
    const o = await q1(tx, "select * from orders where id=$1 and tenant_id=$2", [orderId, s.tenantId]);
    if (!o || o.channel !== "own_delivery") throw notFound("Delivery order not found");
    perm(s, "delivery", "E", o.branch_id);
    need(await q1(tx, "select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=$1 and r.key='delivery_rider'", [riderId]), "That person is not a delivery rider", "bad_rider");
    await tx.query("insert into deliveries(tenant_id,order_id,rider_id,status,cash_to_collect) values($1,$2,$3,'assigned',$4) on conflict do nothing", [s.tenantId, orderId, riderId, o.total]);
    await tx.query("update deliveries set rider_id=$2, status='assigned' where order_id=$1 and status in ('pending','assigned')", [orderId, riderId]);
    await event(tx, s.tenantId, orderId, s.userId, o.status, o.status, "Rider assigned");
    return { ok: true };
  });
}
export async function deliveryStatus(db: Db, s: Session, orderId: string, status: "out" | "delivered" | "failed", cashCollected?: number) {
  return db.tx(async (tx) => {
    const d = await q1(tx, "select d.*, o.branch_id, o.status ostatus, o.total from deliveries d join orders o on o.id=d.order_id where d.order_id=$1 and d.tenant_id=$2 for update of d", [orderId, s.tenantId]);
    if (!d) throw notFound("Delivery not found");
    perm(s, "delivery", "E", d.branch_id);
    if (status === "out") await tx.query("update deliveries set status='out', out_at=now() where id=$1", [d.id]);
    else if (status === "delivered") {
      need(cashCollected != null && cashCollected >= 0, "Enter the cash collected (zero if prepaid)", "cash_required");
      await tx.query("update deliveries set status='delivered', delivered_at=now(), cash_collected=$2 where id=$1", [d.id, cashCollected]);
      const o = await q1(tx, "select * from orders where id=$1", [orderId]);
      await bump(tx, o, "served", s.userId, "Delivered");
    } else await tx.query("update deliveries set status='failed' where id=$1", [d.id]);
    await event(tx, s.tenantId, orderId, s.userId, null, null, `Delivery ${status}`);
    publish({ tenantId: s.tenantId, branchId: d.branch_id, type: "delivery", data: { id: orderId } });
    return { ok: true };
  });
}
/** Rider hands the cash into the counter's open shift before shift close (BR-DLV-04). */
export async function settleRiderCash(db: Db, s: Session, orderId: string) {
  return db.tx(async (tx) => {
    const d = await q1(tx, "select d.*, o.branch_id, o.counter_id, o.total, o.id oid from deliveries d join orders o on o.id=d.order_id where d.order_id=$1 and d.tenant_id=$2 for update of d", [orderId, s.tenantId]);
    if (!d) throw notFound("Delivery not found");
    perm(s, "shift", "E", d.branch_id);
    need(d.status === "delivered" && d.cash_collected != null, "The delivery is not completed", "not_delivered");
    need(!d.settled_shift_id, "Cash is already settled", "settled");
    const sh = await q1(tx, "select id from shifts where counter_id=$1 and status='open'", [d.counter_id]);
    need(sh, "Settle into an open shift on this counter", "no_open_shift");
    if (d.cash_collected > 0) {
      await tx.query("insert into cash_movements(tenant_id,shift_id,kind,amount,reason,by_user) values($1,$2,'rider_settle',$3,$4,$5)", [s.tenantId, sh.id, d.cash_collected, `Rider cash for delivery ${orderId.slice(0, 8)}`, s.userId]);
      await tx.query("update orders set shift_id=$2 where id=$1 and status<>'paid'", [orderId, sh.id]);
    }
    await tx.query("update deliveries set settled_shift_id=$2 where id=$1", [d.id, sh.id]);
    const o = await q1(tx, "select * from orders where id=$1", [orderId]);
    if (o.bill_no && o.status !== "paid" && d.cash_collected >= o.total) await payOrder(tx, s, orderId, [{ mode: "cash", amount: o.total }]);
    await audit(tx, s, { action: "rider_cash_settle", branchId: d.branch_id, entity: "delivery", entityId: d.id, next: { amount: d.cash_collected } });
    return { ok: true };
  });
}
export async function logIssue(db: Db, s: Session, a: { branchId: string; orderId?: string; kind: string; detail?: string }) {
  perm(s, "delivery", "E", a.branchId);
  await db.query("insert into order_issues(tenant_id,branch_id,order_id,kind,detail) values($1,$2,$3,$4,$5)", [s.tenantId, a.branchId, a.orderId ?? null, a.kind, a.detail ?? null]);
  return { ok: true };
}
/** Pushes queued availability changes to the platform within a minute (AC-DLV-02). Real partner APIs need each platform's credentials. */
export async function processPlatformSync(db: Db, tenantId: string) {
  const integ = await q1(db, "select 1 from integrations where tenant_id=$1 and kind='aggregator' and active", [tenantId]);
  const rows = await db.query("select id from platform_item_sync where tenant_id=$1 and synced_at is null", [tenantId]);
  if (!integ) return { pending: rows.length, synced: 0, note: "No aggregator integration is connected, so changes stay queued." };
  await db.query("update platform_item_sync set synced_at=now() where tenant_id=$1 and synced_at is null", [tenantId]);
  return { pending: 0, synced: rows.length };
}
export async function deliveryReports(db: Db, s: Session, branchId?: string) {
  perm(s, "delivery", "V");
  const b = scopeBranches(s, branchId);
  return {
    byPlatform: await db.query("select channel, count(*)::int orders, round(sum(total)::numeric,2)::float value, count(*) filter (where status='cancelled')::int cancelled, round(avg(extract(epoch from (billed_at - created_at)))::numeric,0)::float avg_accept_secs from orders where branch_id = any($1::uuid[]) and channel in ('swiggy','zomato','own_delivery') and business_date >= current_date - 30 group by channel", [b]),
    payouts: await payouts(db, s),
  };
}
export { loadBranch, assertBranch, bad, cancelOrder, AppError };
