// Purchase (Module 12) and Production (Module 13).
import type { Db } from "../db.ts";
import { audit, require as perm, requireApproval, scopeBranches, AppError, type Session } from "../core.ts";
import { yieldVariance, businessDate } from "../../lib/billing.ts";
import { q1, r2, need, conflict, notFound, raise, loadTenant, bad } from "./common.ts";
import { consume } from "./orders.ts";
import { receiveInto } from "./menu.ts";

const FSSAI = /^[0-9]{14}$/;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

// ---------------------------------------------------------------- vendors
export async function vendors(db: Db, s: Session) {
  perm(s, "purchase", "V");
  return db.query("select v.*, (v.fssai_expiry is not null and v.fssai_expiry < current_date) fssai_expired, (select json_agg(json_build_object('materialId', r.material_id, 'material', m.name, 'rate', r.rate)) from vendor_rates r join materials m on m.id=r.material_id where r.vendor_id=v.id) rates from vendors v where v.tenant_id=$1 and v.active order by v.name", [s.tenantId]);
}
export async function saveVendor(db: Db, s: Session, a: { id?: string; name: string; gstin?: string; fssaiNo?: string; fssaiExpiry?: string; paymentTermsDays?: number; foodVendor?: boolean; approved?: boolean; rates?: { materialId: string; rate: number }[] }) {
  return db.tx(async (tx) => {
    perm(s, "purchase", "E");
    need(a.name?.trim(), "Enter the vendor name");
    if (a.gstin) need(GSTIN.test(a.gstin), "GSTIN format is not valid", "bad_gstin");
    if (a.fssaiNo) need(FSSAI.test(a.fssaiNo), "FSSAI licence must be 14 digits", "bad_fssai");
    const food = a.foodVendor ?? true;
    if (food && a.approved !== false) need(a.fssaiNo, "A food vendor needs a valid FSSAI licence number", "fssai_required");              // BR-PUR-04
    if (a.fssaiExpiry && new Date(a.fssaiExpiry) < new Date(businessDate(new Date()))) throw bad("This FSSAI licence has expired", "fssai_expired");
    let id = a.id;
    const v = [a.name.trim(), a.gstin ?? null, a.fssaiNo ?? null, a.fssaiExpiry ?? null, a.paymentTermsDays ?? 15, food, a.approved ?? true];
    if (id) await tx.query("update vendors set name=$2,gstin=$3,fssai_no=$4,fssai_expiry=$5,payment_terms_days=$6,food_vendor=$7,approved=$8 where id=$1 and tenant_id=$9", [id, ...v, s.tenantId]);
    else id = (await tx.query("insert into vendors(tenant_id,name,gstin,fssai_no,fssai_expiry,payment_terms_days,food_vendor,approved) values($1,$2,$3,$4,$5,$6,$7,$8) returning id", [s.tenantId, ...v]))[0].id;
    for (const r of a.rates ?? []) { need(r.rate > 0, "Rate must be above zero"); await tx.query("insert into vendor_rates values($1,$2,$3) on conflict (vendor_id,material_id) do update set rate=$3", [id, r.materialId, r.rate]); }
    await audit(tx, s, { action: "vendor_save", entity: "vendor", entityId: id });
    return { id };
  });
}

// ---------------------------------------------------------------- indent -> PO -> GRN -> invoice
const nextNo = async (tx: Db, prefix: string, table: string, tenantId: string) => `${prefix}/${new Date().getFullYear()}/${String((await q1(tx, `select count(*)::int+1 n from ${table} where tenant_id=$1`, [tenantId])).n).padStart(4, "0")}`;

export async function createIndent(db: Db, s: Session, a: { branchId: string; storeId: string; neededBy?: string; lines?: { materialId: string; qty: number }[]; fromReorder?: boolean }) {
  return db.tx(async (tx) => {
    perm(s, "inventory", "E", a.branchId);
    let lines = a.lines ?? [];
    if (a.fromReorder) lines = (await tx.query("select material_id, greatest(par_level - qty, 0)::float qty from stock_levels where store_id=$1 and qty <= reorder_level and reorder_level > 0", [a.storeId])).map((r) => ({ materialId: r.material_id, qty: r.qty }));
    need(lines.length, "There is nothing to indent", "empty");
    for (const l of lines) need(l.qty > 0, "Quantity must be above zero");
    const ind = (await tx.query("insert into indents(tenant_id,branch_id,store_id,no,status,raised_by,needed_by) values($1,$2,$3,$4,'submitted',$5,$6) returning *", [s.tenantId, a.branchId, a.storeId, await nextNo(tx, "IND", "indents", s.tenantId), s.userId, a.neededBy ?? null]))[0];
    for (const l of lines) await tx.query("insert into indent_lines(indent_id,material_id,qty,suggested) values($1,$2,$3,$3)", [ind.id, l.materialId, l.qty]);
    await audit(tx, s, { action: "indent_create", branchId: a.branchId, entity: "indent", entityId: ind.id });
    return ind;
  });
}
export async function decideIndent(db: Db, s: Session, id: string, approve: boolean) {
  const i = await q1(db, "select * from indents where id=$1 and tenant_id=$2", [id, s.tenantId]);
  if (!i) throw notFound("Indent not found");
  perm(s, "purchase", "A", i.branch_id);
  need(i.status === "submitted", "This indent is already decided", "decided");
  need(i.raised_by !== s.userId, "You cannot approve your own indent", "self_approval");
  await db.query("update indents set status=$2, approved_by=$3 where id=$1", [id, approve ? "approved" : "rejected", s.userId]);
  await audit(db, s, { action: approve ? "indent_approve" : "indent_reject", branchId: i.branch_id, entity: "indent", entityId: id });
  return { ok: true };
}
export async function indents(db: Db, s: Session, branchId?: string) {
  perm(s, "purchase", "V");
  const rows = await db.query("select i.*, b.name branch, u.name raised_by_name from indents i join branches b on b.id=i.branch_id left join users u on u.id=i.raised_by where i.tenant_id=$1 and i.branch_id = any($2::uuid[]) order by i.at desc limit 60", [s.tenantId, scopeBranches(s, branchId)]);
  for (const r of rows as any[]) r.lines = await db.query("select l.*, m.name, m.unit from indent_lines l join materials m on m.id=l.material_id where l.indent_id=$1", [r.id]);
  return rows;
}
/** Head office can combine approved indents into one order (BR-PUR-03 and BR-PUR-04 enforced here, AC-PUR-02). */
export async function createPO(db: Db, s: Session, a: { vendorId: string; storeId: string; indentIds?: string[]; lines: { materialId: string; qty: number; rate?: number }[]; sentVia?: "email" | "whatsapp" }) {
  return db.tx(async (tx) => {
    perm(s, "purchase", "E");
    const v = await q1(tx, "select * from vendors where id=$1 and tenant_id=$2 and active", [a.vendorId, s.tenantId]);
    if (!v) throw notFound("Vendor not found");
    const st = await q1(tx, "select st.*, b.franchise_group_id, b.ownership from stores st join branches b on b.id=st.branch_id where st.id=$1 and st.tenant_id=$2", [a.storeId, s.tenantId]);
    if (!st) throw notFound("Store not found");
    need(s.branchIds.includes(st.branch_id), "That store is outside your access", "scope");
    need(a.lines?.length, "Add at least one item", "empty");
    if (v.food_vendor) {                                                                                         // BR-PUR-04
      need(v.fssai_no && FSSAI.test(v.fssai_no) && (!v.fssai_expiry || new Date(v.fssai_expiry) >= new Date(businessDate(new Date()))), "This vendor has no valid FSSAI licence, so it cannot supply food items", "fssai_invalid");
    }
    let fg: any = null;
    if (st.franchise_group_id) fg = await q1(tx, "select * from franchise_groups where id=$1", [st.franchise_group_id]);
    const ids = a.lines.map((l) => l.materialId);
    const mats = await tx.query("select * from materials where id = any($1::uuid[]) and tenant_id=$2", [ids, s.tenantId]);
    need(mats.length === new Set(ids).size, "A material was not found", "bad_material");
    if (fg?.approved_vendor_only && mats.some((m) => m.brand_critical) && !v.approved)                          // BR-PUR-03
      throw new AppError(403, "unapproved_vendor", "Franchise branches buy brand-critical items only from approved vendors or the central kitchen");
    const po = (await tx.query("insert into purchase_orders(tenant_id,branch_id,store_id,vendor_id,no,indent_ids,sent_via,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning *", [s.tenantId, st.branch_id, a.storeId, a.vendorId, await nextNo(tx, "PO", "purchase_orders", s.tenantId), a.indentIds ?? [], a.sentVia ?? null, s.userId]))[0];
    for (const l of a.lines) {
      need(l.qty > 0, "Quantity must be above zero");
      const rate = l.rate ?? (await q1(tx, "select rate from vendor_rates where vendor_id=$1 and material_id=$2", [a.vendorId, l.materialId]))?.rate;
      need(rate > 0, "Enter a rate for each item", "no_rate");
      await tx.query("insert into po_lines(po_id,material_id,qty,rate) values($1,$2,$3,$4)", [po.id, l.materialId, l.qty, rate]);
    }
    if (a.indentIds?.length) await tx.query("update indents set status='ordered' where id = any($1::uuid[]) and tenant_id=$2 and status='approved'", [a.indentIds, s.tenantId]);
    if (a.sentVia) await tx.query("insert into outbox(tenant_id,channel,to_addr,kind,body) values($1,$2,$3,'purchase_order',$4)", [s.tenantId, a.sentVia, v.name, `Purchase order ${po.no} from ${s.name}`]);
    await audit(tx, s, { action: "po_create", branchId: st.branch_id, entity: "purchase_order", entityId: po.id });
    return po;
  });
}
export async function purchaseOrders(db: Db, s: Session, status?: string) {
  perm(s, "purchase", "V");
  const rows = await db.query("select po.*, v.name vendor, b.name branch, (select round(sum(l.qty*l.rate)::numeric,2)::float from po_lines l where l.po_id=po.id) value from purchase_orders po join vendors v on v.id=po.vendor_id left join branches b on b.id=po.branch_id where po.tenant_id=$1 and (po.branch_id is null or po.branch_id = any($2::uuid[])) and ($3::text is null or po.status=$3) order by po.at desc limit 80", [s.tenantId, s.branchIds, status ?? null]);
  for (const r of rows as any[]) { r.grns = await db.query("select id, no from grns where po_id=$1 order by at", [r.id]); r.lines = await db.query("select l.*, m.name, m.unit, m.purchase_unit, m.purchase_factor from po_lines l join materials m on m.id=l.material_id where l.po_id=$1", [r.id]); }
  return rows;
}
/** Goods receipt: stock goes up at the receipt price. Over-receipt beyond tolerance needs approval (BR-PUR-01, AC-PUR-03). */
export async function receiveGrn(db: Db, s: Session, a: { poId: string; lines: { materialId: string; accepted: number; short?: number; rejected?: number; expiry?: string; batchNo?: string }[]; approvalPin?: string }) {
  return db.tx(async (tx) => {
    const po = await q1(tx, "select * from purchase_orders where id=$1 and tenant_id=$2 for update", [a.poId, s.tenantId]);
    if (!po) throw notFound("Purchase order not found");
    perm(s, "inventory", "E", po.branch_id);
    need(["issued", "part_received"].includes(po.status), "This order is closed", "po_closed");
    const tenant = await loadTenant(tx, s.tenantId);
    const plines = await tx.query("select * from po_lines where po_id=$1", [a.poId]);
    let needsApproval = false;
    for (const l of a.lines) {
      need(l.accepted >= 0 && (l.short ?? 0) >= 0 && (l.rejected ?? 0) >= 0, "Quantities cannot be negative");
      const pl = plines.find((x) => x.material_id === l.materialId);
      need(pl, "That item is not on the purchase order", "not_on_po");
      if (pl.received + l.accepted > pl.qty * (1 + tenant.po_receipt_tolerance_pct / 100) + 1e-6) needsApproval = true;
    }
    let approver: string | null = null;
    if (needsApproval) approver = await requireApproval(tx, s, po.branch_id, { kind: "excess_receipt" }, a.approvalPin, "Receipt above order tolerance");
    const grn = (await tx.query("insert into grns(tenant_id,po_id,store_id,no,received_by,approved_excess_by) values($1,$2,$3,$4,$5,$6) returning *", [s.tenantId, a.poId, po.store_id, await nextNo(tx, "GRN", "grns", s.tenantId), s.userId, approver]))[0];
    for (const l of a.lines) {
      const pl = plines.find((x) => x.material_id === l.materialId)!;
      const m = await q1(tx, "select * from materials where id=$1", [l.materialId]);
      await tx.query("insert into grn_lines(grn_id,material_id,qty_accepted,qty_short,qty_rejected,rate,expiry,batch_no) values($1,$2,$3,$4,$5,$6,$7,$8)", [grn.id, l.materialId, l.accepted, l.short ?? 0, l.rejected ?? 0, pl.rate, l.expiry ?? null, l.batchNo ?? null]);
      await tx.query("update po_lines set received=received+$2 where id=$1", [pl.id, l.accepted]);
      // PO quantities are in the purchase unit; stock is kept in the base unit
      if (l.accepted > 0) await receiveInto(tx, s.tenantId, po.store_id, l.materialId, l.accepted * m.purchase_factor, pl.rate / m.purchase_factor, { expiry: l.expiry, batchNo: l.batchNo ?? grn.no, kind: "receipt", refType: "grn", refId: grn.id, userId: s.userId, reason: `GRN ${grn.no}` });
      if ((l.rejected ?? 0) > 0) await tx.query("insert into debit_notes(tenant_id,vendor_id,grn_id,amount,reason) values($1,$2,$3,$4,'Rejected on receipt')", [s.tenantId, po.vendor_id, grn.id, r2((l.rejected ?? 0) * pl.rate)]);
    }
    const open = await q1(tx, "select count(*)::int n from po_lines where po_id=$1 and received < qty - 0.0001", [a.poId]);
    await tx.query("update purchase_orders set status=$2 where id=$1", [a.poId, open.n ? "part_received" : "received"]);
    await audit(tx, s, { action: "grn_receive", branchId: po.branch_id, entity: "grn", entityId: grn.id, approverId: approver });
    return grn;
  });
}
/** Three-way match. A difference holds the invoice with the difference shown (BR-PUR-02, AC-PUR-01). */
export async function enterInvoice(db: Db, s: Session, a: { poId: string; grnId: string; invNo: string; invDate: string; amount: number }) {
  return db.tx(async (tx) => {
    perm(s, "finance", "E");
    need(a.invNo?.trim() && a.amount > 0, "Enter the invoice number and amount");
    const po = await q1(tx, "select * from purchase_orders where id=$1 and tenant_id=$2", [a.poId, s.tenantId]);
    if (!po) throw notFound("Purchase order not found");
    const v = await q1(tx, "select * from vendors where id=$1", [po.vendor_id]);
    const expected = (await q1(tx, "select coalesce(sum(gl.qty_accepted * gl.rate),0) v from grn_lines gl where gl.grn_id=$1", [a.grnId])).v;
    const diff = r2(a.amount - expected);
    const status = Math.abs(diff) > 0.01 ? "held" : "matched";
    try {
      const inv = (await tx.query("insert into supplier_invoices(tenant_id,vendor_id,po_id,grn_id,inv_no,inv_date,amount,expected_amount,difference,status,due_date) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date + $12::int) returning *", [s.tenantId, po.vendor_id, a.poId, a.grnId, a.invNo.trim(), a.invDate, a.amount, expected, diff, status, a.invDate, v.payment_terms_days]))[0];
      await audit(tx, s, { action: "invoice_enter", entity: "supplier_invoice", entityId: inv.id, next: { status, diff } });
      return inv;
    } catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("This vendor invoice number is already entered", "duplicate_invoice"); throw e; }
  });
}
export async function approveInvoice(db: Db, s: Session, id: string, a: { approvalPin?: string; reason?: string }) {
  return db.tx(async (tx) => {
    perm(s, "finance", "E");
    const inv = await q1(tx, "select * from supplier_invoices where id=$1 and tenant_id=$2 for update", [id, s.tenantId]);
    if (!inv) throw notFound("Invoice not found");
    need(["matched", "held"].includes(inv.status), "This invoice is already approved", "decided");
    let approver: string | null = null;
    if (inv.status === "held") approver = await requireApproval(tx, s, s.branchIds[0], { kind: "invoice_variance" }, a.approvalPin, a.reason);   // BR-PUR-02
    await tx.query("update supplier_invoices set status='approved', approved_by=$2 where id=$1", [id, approver ?? s.userId]);
    await audit(tx, s, { action: "invoice_approve", entity: "supplier_invoice", entityId: id, approverId: approver, reason: a.reason });
    return { ok: true };
  });
}
export async function invoices(db: Db, s: Session) {
  perm(s, "finance", "V");
  return db.query("select i.*, v.name vendor, po.no po_no from supplier_invoices i join vendors v on v.id=i.vendor_id left join purchase_orders po on po.id=i.po_id where i.tenant_id=$1 order by i.inv_date desc limit 100", [s.tenantId]);
}
export async function purchaseReports(db: Db, s: Session) {
  perm(s, "purchase", "V");
  return {
    register: await db.query("select po.no, v.name vendor, po.status, po.at, (select round(sum(l.qty*l.rate)::numeric,2)::float from po_lines l where l.po_id=po.id) value from purchase_orders po join vendors v on v.id=po.vendor_id where po.tenant_id=$1 order by po.at desc limit 100", [s.tenantId]),
    pending: await db.query("select po.no, v.name vendor, m.name material, (l.qty - l.received)::float pending from po_lines l join purchase_orders po on po.id=l.po_id join vendors v on v.id=po.vendor_id join materials m on m.id=l.material_id where po.tenant_id=$1 and l.received < l.qty and po.status in ('issued','part_received')", [s.tenantId]),
    priceChanges: await db.query("select m.name, sb.cost::float, sb.received_at from stock_batches sb join materials m on m.id=sb.material_id where sb.tenant_id=$1 and sb.batch_no like 'GRN%' order by m.name, sb.received_at", [s.tenantId]),
    vendorQuality: await db.query("select v.name vendor, sum(gl.qty_accepted)::float accepted, sum(gl.qty_rejected)::float rejected, sum(gl.qty_short)::float short from grn_lines gl join grns g on g.id=gl.grn_id join purchase_orders po on po.id=g.po_id join vendors v on v.id=po.vendor_id where g.tenant_id=$1 group by v.name", [s.tenantId]),
  };
}

// ---------------------------------------------------------------- production
/** Plan for a date from par shortfall, approved indents and advance orders (Module 13). */
export async function buildPlan(db: Db, s: Session, a: { storeId: string; date: string }) {
  return db.tx(async (tx) => {
    perm(s, "production", "E");
    const st = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.storeId, s.tenantId]);
    if (!st) throw notFound("Store not found");
    need(s.branchIds.includes(st.branch_id), "That store is outside your access", "scope");
    const semi = await tx.query("select m.id, m.name from materials m where m.tenant_id=$1 and m.semi_finished", [s.tenantId]);
    const out = [];
    for (const m of semi) {
      const par = await q1(tx, "select greatest(par_level - qty,0)::float need from stock_levels where store_id=$1 and material_id=$2", [a.storeId, m.id]);
      const ind = (await q1(tx, "select coalesce(sum(l.qty),0)::float v from indent_lines l join indents i on i.id=l.indent_id where i.tenant_id=$1 and i.status in ('approved','submitted') and l.material_id=$2 and (i.needed_by is null or i.needed_by <= $3::date)", [s.tenantId, m.id, a.date])).v;
      const adv = (await q1(tx, `select coalesce(sum(rl.qty * oi.qty / r.yield_qty),0)::float v from orders o join order_items oi on oi.order_id=o.id join recipes r on r.id=oi.recipe_id join recipe_lines rl on rl.recipe_id=r.id where o.tenant_id=$1 and o.is_advance and o.due_at::date=$2::date and o.status not in ('cancelled','refunded') and rl.material_id=$3`, [s.tenantId, a.date, m.id])).v;   // AC-ORD-03
      const qty = r2((par?.need ?? 0) + ind + adv);
      if (qty <= 0) continue;
      await tx.query("insert into production_plans(tenant_id,store_id,plan_date,material_id,qty,sources) values($1,$2,$3,$4,$5,$6) on conflict (store_id,plan_date,material_id) do update set qty=$5, sources=$6", [s.tenantId, a.storeId, a.date, m.id, qty, JSON.stringify({ par: par?.need ?? 0, indents: ind, advanceOrders: adv })]);
      out.push({ material: m.name, qty, par: par?.need ?? 0, indents: ind, advanceOrders: adv });
    }
    return out;
  });
}
export async function plans(db: Db, s: Session, date: string) {
  perm(s, "production", "V");
  return db.query("select p.*, m.name material, m.unit, st.name store from production_plans p join materials m on m.id=p.material_id join stores st on st.id=p.store_id where p.tenant_id=$1 and p.plan_date=$2 and st.branch_id = any($3::uuid[]) order by m.name", [s.tenantId, date, s.branchIds]);
}
export async function startBatch(db: Db, s: Session, a: { storeId: string; materialId: string; expectedYield: number; planId?: string }) {
  return db.tx(async (tx) => {
    perm(s, "production", "E");
    need(a.expectedYield > 0, "Expected yield must be above zero");
    const st = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.storeId, s.tenantId]);
    if (!st) throw notFound("Store not found");
    need(s.branchIds.includes(st.branch_id), "That store is outside your access", "scope");
    const r = await q1(tx, "select * from recipes where tenant_id=$1 and material_id=$2 order by version desc limit 1", [s.tenantId, a.materialId]);
    need(r, "This material has no recipe, so it cannot be produced", "no_recipe");
    const no = `B${businessDate(new Date()).replace(/-/g, "")}-${String((await q1(tx, "select count(*)::int+1 n from production_batches where tenant_id=$1 and made_at::date = current_date", [s.tenantId])).n).padStart(3, "0")}`;
    const b = (await tx.query("insert into production_batches(tenant_id,store_id,plan_id,batch_no,material_id,expected_yield) values($1,$2,$3,$4,$5,$6) returning *", [s.tenantId, a.storeId, a.planId ?? null, no, a.materialId, a.expectedYield]))[0];
    const scale = a.expectedYield / r.yield_qty;
    for (const l of await tx.query("select rl.material_id, rl.qty, coalesce(sl.avg_cost, m.last_cost) cost from recipe_lines rl join materials m on m.id=rl.material_id left join stock_levels sl on sl.material_id=m.id and sl.store_id=$2 where rl.recipe_id=$1", [r.id, a.storeId]))
      await tx.query("insert into batch_inputs(batch_id,material_id,qty,unit_cost) values($1,$2,$3,$4)", [b.id, l.material_id, r2(l.qty * scale * 10000) / 10000, l.cost]);
    await audit(tx, s, { action: "batch_start", branchId: st.branch_id, entity: "batch", entityId: b.id });
    return { ...b, inputs: await tx.query("select bi.*, m.name, m.unit from batch_inputs bi join materials m on m.id=bi.material_id where bi.batch_id=$1", [b.id]) };
  });
}
/** A batch closes only when the actual yield is entered. Raw materials reduce and the finished batch is added at actual cost (BR-PRD-01, BR-PRD-02, AC-PRD-01). */
export async function closeBatch(db: Db, s: Session, batchId: string, a: { actualYield: number; useByHours?: number; inputs?: { materialId: string; qty: number }[] }) {
  return db.tx(async (tx) => {
    const b = await q1(tx, "select * from production_batches where id=$1 and tenant_id=$2 for update", [batchId, s.tenantId]);
    if (!b) throw notFound("Batch not found");
    const st = await q1(tx, "select * from stores where id=$1", [b.store_id]);
    perm(s, "production", "E", st.branch_id);
    need(b.status === "open", "This batch is already closed", "closed");
    need(Number.isFinite(a.actualYield) && a.actualYield > 0, "Enter the actual yield to close the batch", "yield_required");
    if (a.inputs) for (const i of a.inputs) await tx.query("update batch_inputs set qty=$3 where batch_id=$1 and material_id=$2", [batchId, i.materialId, i.qty]);
    let cost = 0;
    for (const i of await tx.query("select * from batch_inputs where batch_id=$1", [batchId])) {
      await consume(tx, s.tenantId, [st], i.material_id, i.qty, "production_out", "batch", batchId, s.userId, `Batch ${b.batch_no}`, st.id);
      cost += i.qty * i.unit_cost;
    }
    cost = r2(cost);
    const unit = Math.round((cost / a.actualYield) * 10000) / 10000;
    const m = await q1(tx, "select perishable from materials where id=$1", [b.material_id]);
    const useBy = new Date(Date.now() + (a.useByHours ?? (m.perishable ? 24 : 24 * 30)) * 3600000);
    await receiveInto(tx, s.tenantId, b.store_id, b.material_id, a.actualYield, unit, { expiry: useBy.toISOString().slice(0, 10), batchNo: b.batch_no, kind: "production_in", refType: "batch", refId: batchId, userId: s.userId, reason: `Batch ${b.batch_no}` });
    const variance = yieldVariance(b.expected_yield, a.actualYield);
    await tx.query("update production_batches set status='closed', actual_yield=$2, variance_pct=$3, made_at=now(), use_by=$4, cost=$5, unit_cost=$6 where id=$1", [batchId, a.actualYield, variance, useBy.toISOString(), cost, unit]);
    const tenant = await loadTenant(tx, s.tenantId);
    if (Math.abs(variance) > tenant.yield_variance_pct) await raise(tx, s.tenantId, st.branch_id, "yield_variance", `Batch ${b.batch_no} yield ${variance > 0 ? "above" : "below"} plan by ${Math.abs(variance)}%`, `yv-${batchId}`);   // BR-PRD-02
    await audit(tx, s, { action: "batch_close", branchId: st.branch_id, entity: "batch", entityId: batchId, next: { actual: a.actualYield, variance, unitCost: unit } });
    return { cost, unitCost: unit, variancePct: variance, useBy };
  });
}
export async function signOffQc(db: Db, s: Session, batchId: string, qc: { taste: boolean; consistency: boolean; temperature?: number; note?: string }) {
  perm(s, "production", "E");
  const b = await q1(db, "select * from production_batches where id=$1 and tenant_id=$2", [batchId, s.tenantId]);
  if (!b) throw notFound("Batch not found");
  need(b.status === "closed", "Close the batch with its actual yield before quality sign-off", "not_closed");
  need(qc.taste && qc.consistency, "Taste and consistency must both pass to sign off", "qc_failed");
  await db.query("update production_batches set qc=$2, qc_signed_by=$3 where id=$1", [batchId, JSON.stringify(qc), s.userId]);
  await audit(db, s, { action: "batch_qc", entity: "batch", entityId: batchId, next: qc });
  return { ok: true };
}
/** Dispatch to a branch. Expired batches are blocked (BR-PRD-03). A different GSTIN needs a tax invoice (BR-PRD-04, AC-PRD-02). */
export async function dispatchBatch(db: Db, s: Session, a: { batchId: string; toStoreId: string; qty: number }) {
  return db.tx(async (tx) => {
    const b = await q1(tx, "select * from production_batches where id=$1 and tenant_id=$2 for update", [a.batchId, s.tenantId]);
    if (!b) throw notFound("Batch not found");
    const from = await q1(tx, "select st.*, br.gstin, br.state from stores st join branches br on br.id=st.branch_id where st.id=$1", [b.store_id]);
    perm(s, "production", "E", from.branch_id);
    need(b.status === "closed", "The batch is not closed", "not_closed");
    need(b.qc_signed_by, "Quality sign-off is needed before dispatch", "qc_required");
    if (b.use_by && new Date(b.use_by) < new Date()) throw conflict("This batch has passed its use-by time and cannot be sent", "batch_expired");        // AC-PRD-03
    const to = await q1(tx, "select st.*, br.gstin, br.state, br.ownership, br.franchise_group_id from stores st join branches br on br.id=st.branch_id where st.id=$1 and st.tenant_id=$2", [a.toStoreId, s.tenantId]);
    if (!to) throw notFound("Destination store not found");
    need(a.qty > 0, "Quantity must be above zero");
    const sl = await q1(tx, "select qty from stock_levels where store_id=$1 and material_id=$2", [from.id, b.material_id]);
    need(sl && sl.qty >= a.qty - 0.0001, "Not enough of this batch in stock", "insufficient");
    const out = await consume(tx, s.tenantId, [from], b.material_id, a.qty, "transfer_out", "batch", b.id, s.userId, `Dispatch ${b.batch_no}`, from.id);
    const no = `DC/${new Date().getFullYear()}/${String((await q1(tx, "select count(*)::int+1 n from transfers where tenant_id=$1", [s.tenantId])).n).padStart(4, "0")}`;
    const tr = (await tx.query("insert into transfers(tenant_id,no,from_store,to_store,challan,sent_by) values($1,$2,$3,$4,$5,$6) returning *", [s.tenantId, no, from.id, to.id, no, s.userId]))[0];
    await tx.query("insert into transfer_lines(transfer_id,material_id,qty_sent,unit_cost) values($1,$2,$3,$4)", [tr.id, b.material_id, a.qty, b.unit_cost ?? out.cost]);
    let invoiceNo: string | null = null;
    if (to.gstin && from.gstin && to.gstin !== from.gstin) {                                                                  // different GSTIN: tax invoice, not only a challan
      const taxable = r2(a.qty * (b.unit_cost ?? out.cost));
      const same = (to.state ?? "") === (from.state ?? "");
      invoiceNo = `TI/${new Date().getFullYear()}/${String((await q1(tx, "select count(*)::int+1 n from tax_invoices where tenant_id=$1", [s.tenantId])).n).padStart(4, "0")}`;
      const gst = r2(taxable * 0.05);
      const buyer = await q1(tx, "select name from branches where id=$1", [to.branch_id]);
      const inv = (await tx.query("insert into tax_invoices(tenant_id,no,kind,buyer_name,buyer_gstin,taxable,cgst,sgst,igst,ref_id) values($1,$2,'dispatch',$3,$4,$5,$6,$7,$8,$9) returning id", [s.tenantId, invoiceNo, buyer.name, to.gstin, taxable, same ? r2(gst / 2) : 0, same ? r2(gst - r2(gst / 2)) : 0, same ? 0 : gst, tr.id]))[0];
      await tx.query("update transfers set tax_invoice_id=$2 where id=$1", [tr.id, inv.id]);
    }
    await audit(tx, s, { action: "batch_dispatch", branchId: from.branch_id, entity: "batch", entityId: b.id, next: { to: to.name, qty: a.qty, invoiceNo } });
    return { transferId: tr.id, challan: no, taxInvoice: invoiceNo };
  });
}
export async function batches(db: Db, s: Session) {
  perm(s, "production", "V");
  return db.query("select pb.*, m.name material, m.unit, st.name store, (pb.use_by is not null and pb.use_by < now()) expired from production_batches pb join materials m on m.id=pb.material_id join stores st on st.id=pb.store_id where pb.tenant_id=$1 and st.branch_id = any($2::uuid[]) order by pb.made_at desc nulls first, pb.batch_no desc limit 80", [s.tenantId, s.branchIds]);
}
export async function productionReports(db: Db, s: Session) {
  perm(s, "production", "V");
  return {
    vsPlan: await db.query("select p.plan_date, m.name, p.qty::float planned, coalesce((select sum(actual_yield) from production_batches b where b.plan_id=p.id),0)::float made from production_plans p join materials m on m.id=p.material_id where p.tenant_id=$1 order by p.plan_date desc limit 40", [s.tenantId]),
    yield: await db.query("select m.name, avg(variance_pct)::float avg_variance, count(*)::int batches from production_batches b join materials m on m.id=b.material_id where b.tenant_id=$1 and b.status='closed' group by m.name", [s.tenantId]),
    dispatch: await db.query("select t.no, t.status, ft.name to_store, t.sent_at, (select string_agg(m.name || ' ' || l.qty_sent, ', ') from transfer_lines l join materials m on m.id=l.material_id where l.transfer_id=t.id) lines from transfers t join stores ft on ft.id=t.to_store where t.tenant_id=$1 and t.no like 'DC/%' order by t.sent_at desc limit 40", [s.tenantId]),
  };
}
