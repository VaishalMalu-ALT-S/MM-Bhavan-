// Menu & Recipes (Module 10) and Inventory (Module 11).
import { stationSlug, kitchenStations } from "./ops.ts";
import type { Db } from "../db.ts";
import { audit, require as perm, requireApproval, levelFor, RANK, AppError, scopeBranches, assertBranch, type Session } from "../core.ts";
import { weightedAvg } from "../../lib/billing.ts";
import { q1, r2, need, conflict, notFound, raise } from "./common.ts";
import { consume } from "./orders.ts";
import { publish } from "../bus.ts";

// ---------------------------------------------------------------- menu
export async function listMenu(db: Db, s: Session, branchId?: string, forPos = false) {
  if (forPos) perm(s, "pos", "V", branchId); else perm(s, "menu", "V");     // the counter sees the menu through POS rights
  const b = branchId ?? s.branchIds[0];
  assertBranch(s, b);
  const br = await q1(db, "select price_list_id from branches where id=$1", [b]);
  const fg = s.roles.find((r) => r.franchiseGroupId)?.franchiseGroupId ?? null;
  const rows = await db.query(`select i.*, c.name_en category,
      (select price from price_list_entries e where e.price_list_id=$2 and e.item_id=i.id and e.effective_from <= now() order by e.effective_from desc limit 1) price,
      (select json_agg(json_build_object('price', price, 'from', effective_from) order by effective_from) from price_list_entries e where e.price_list_id=$2 and e.item_id=i.id and e.effective_from > now()) upcoming,
      coalesce((select available from item_availability a where a.branch_id=$1 and a.item_id=i.id), true) available,
      (select r.id from recipes r where r.item_id=i.id and r.effective_from <= now() order by r.effective_from desc, r.version desc limit 1) recipe_id
    from menu_items i left join menu_categories c on c.id=i.category_id where i.tenant_id=$3 and i.active and (i.owner_franchise_id is null or i.owner_franchise_id = $4 or $4 is null) order by c.sort, i.name_en`, [b, br?.price_list_id ?? null, s.tenantId, fg]);
  const costs = await db.query("select r.item_id, sum(rl.qty * coalesce(sl.avg_cost, m.last_cost))/max(r.yield_qty)*(1+max(r.wastage_pct)/100) cost from recipes r join recipe_lines rl on rl.recipe_id=r.id join materials m on m.id=rl.material_id left join stock_levels sl on sl.material_id=m.id and sl.store_id=(select id from stores where branch_id=$1 and kind='main' limit 1) where r.item_id is not null and r.effective_from<=now() group by r.id, r.item_id", [b]);
  return rows.map((r) => { const c = costs.find((x) => x.item_id === r.id)?.cost ?? null; return { ...r, cost: c == null ? null : r2(c), foodCostPct: c && r.price ? r2((c / r.price) * 100) : null }; });
}
export async function categories(db: Db, s: Session) { perm(s, "menu", "V"); return db.query("select * from menu_categories where tenant_id=$1 and active order by sort", [s.tenantId]); }

export type ItemIn = { id?: string; categoryId?: string; shortCode: string; nameEn: string; nameTa?: string; nameHi?: string; description?: string; photo?: string; veg: boolean; jain?: boolean; allergens?: string[]; barcode?: string; taxRate?: number; sac?: string; station?: string; prepSecs?: number; serveFrom?: string | null; serveTo?: string | null; packingCharge?: number; calories?: number };
/** Brand items are head office only; a franchise may add local items only if its agreement allows, and each needs approval (BR-MNU-01, AC-MNU-02). */
export async function saveItem(db: Db, s: Session, a: ItemIn) {
  return db.tx(async (tx) => {
    need(a.shortCode?.trim() && a.nameEn?.trim(), "Enter a short code and a name");
    a.station = a.station ? stationSlug(a.station) || "meals" : "meals";
    need(a.station === "none" || /^[a-z0-9][a-z0-9_-]{1,23}$/.test(a.station), "Kitchen section can use letters and numbers only");
    need((a.taxRate ?? 5) >= 0 && (a.taxRate ?? 5) <= 28, "Tax rate looks wrong");
    need(!a.serveFrom || /^\d\d:\d\d/.test(a.serveFrom), "Serving time must be HH:MM");
    const lvl = levelFor(s, "menu");
    const fgId = s.roles.find((r) => r.franchiseGroupId)?.franchiseGroupId ?? null;
    let existing: any = null;
    if (a.id) { existing = await q1(tx, "select * from menu_items where id=$1 and tenant_id=$2", [a.id, s.tenantId]); if (!existing) throw notFound("Item not found"); }
    let ownerFg: string | null = existing?.owner_franchise_id ?? null; let approved = true;
    if (lvl !== "F") {
      if (existing && !existing.owner_franchise_id) throw new AppError(403, "brand_item", "Brand items can only be changed by head office");
      need(RANK[lvl] >= RANK.V, "Your role cannot add menu items", "forbidden");
      const grp = fgId ? await q1(tx, "select * from franchise_groups where id=$1", [fgId]) : null;
      if (!grp?.can_add_local_items) throw new AppError(403, "local_items_off", "Head office has not allowed local items for your branches");
      ownerFg = fgId; approved = false;
    }
    let id = a.id;
    const vals = [a.categoryId ?? null, a.shortCode.trim().toUpperCase(), a.nameEn.trim(), a.nameTa ?? null, a.nameHi ?? null, a.description ?? null, a.photo ?? null, a.veg, !!a.jain, a.allergens ?? [], a.barcode ?? null, a.taxRate ?? 5, a.sac ?? "9963", a.station ?? "meals", a.prepSecs ?? 300, a.serveFrom ?? null, a.serveTo ?? null, a.packingCharge ?? 0, a.calories ?? null];
    try {
      if (id) await tx.query("update menu_items set category_id=$2,short_code=$3,name_en=$4,name_ta=$5,name_hi=$6,description=$7,photo=coalesce($8,photo),veg=$9,jain=$10,allergens=$11,barcode=$12,tax_rate=$13,sac=$14,station=$15,prep_secs=$16,serve_from=$17,serve_to=$18,packing_charge=$19,calories=$20 where id=$1", [id, ...vals]);
      else id = (await tx.query("insert into menu_items(tenant_id,owner_franchise_id,approved,category_id,short_code,name_en,name_ta,name_hi,description,photo,veg,jain,allergens,barcode,tax_rate,sac,station,prep_secs,serve_from,serve_to,packing_charge,calories) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) returning id", [s.tenantId, ownerFg, approved, ...vals]))[0].id;
    } catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("That short code is already used", "duplicate_code"); throw e; }
    await audit(tx, s, { action: existing ? "item_edit" : "item_create", entity: "menu_item", entityId: id, old: existing ? { name: existing.name_en } : undefined, next: { name: a.nameEn, local: !!ownerFg } });
    return { id, pendingApproval: !approved };
  });
}
export async function approveLocalItem(db: Db, s: Session, id: string) {
  perm(s, "menu", "F");
  await db.query("update menu_items set approved=true where id=$1 and tenant_id=$2", [id, s.tenantId]);
  await audit(db, s, { action: "local_item_approved", entity: "menu_item", entityId: id });
  return { ok: true };
}
/** Availability per branch, pushed to every aggregator (AC-DLV-02). Managers may switch it. */
export async function setAvailability(db: Db, s: Session, branchId: string, itemId: string, available: boolean) {
  return db.tx(async (tx) => {
    perm(s, "menu", "E", branchId);
    need(await q1(tx, "select 1 from menu_items where id=$1 and tenant_id=$2", [itemId, s.tenantId]), "Item not found");
    await tx.query("insert into item_availability(tenant_id,branch_id,item_id,available) values($1,$2,$3,$4) on conflict (branch_id,item_id) do update set available=$4, updated_at=now()", [s.tenantId, branchId, itemId, available]);
    for (const p of await tx.query("select platform from platform_status where branch_id=$1", [branchId]))
      await tx.query("insert into platform_item_sync(tenant_id,branch_id,item_id,platform,available) values($1,$2,$3,$4,$5)", [s.tenantId, branchId, itemId, p.platform, available]);
    await audit(tx, s, { action: "item_availability", branchId, entity: "menu_item", entityId: itemId, next: { available } });
    publish({ tenantId: s.tenantId, branchId, type: "menu", data: { itemId, available } });
    return { ok: true };
  });
}
/** Publish a price from a date and time. It never changes an order already open (BR-MNU-02, AC-MNU-01). */
export async function publishPrice(db: Db, s: Session, a: { priceListId: string; itemId: string; price: number; effectiveFrom: string }) {
  return db.tx(async (tx) => {
    perm(s, "menu", "F");
    need(a.price >= 0 && a.price < 100000, "Price looks wrong", "bad_price");
    const at = new Date(a.effectiveFrom);
    need(!isNaN(at.getTime()) && at.getTime() > Date.now() - 60000, "Pick a start time that has not passed", "past_date");
    need(await q1(tx, "select 1 from price_lists where id=$1 and tenant_id=$2", [a.priceListId, s.tenantId]), "Price list not found");
    const old = await q1(tx, "select price from price_list_entries where price_list_id=$1 and item_id=$2 and effective_from <= now() order by effective_from desc limit 1", [a.priceListId, a.itemId]);
    await tx.query("insert into price_list_entries(tenant_id,price_list_id,item_id,price,effective_from,published_by) values($1,$2,$3,$4,$5,$6) on conflict (price_list_id,item_id,effective_from) do update set price=$4", [s.tenantId, a.priceListId, a.itemId, a.price, at.toISOString(), s.userId]);
    await audit(tx, s, { action: "price_publish", entity: "menu_item", entityId: a.itemId, old: { price: old?.price }, next: { price: a.price, from: at.toISOString() } });
    return { ok: true };
  });
}
export async function priceHistory(db: Db, s: Session, itemId: string) {
  perm(s, "menu", "V");
  return db.query("select l.name list, e.price, e.effective_from, u.name by from price_list_entries e join price_lists l on l.id=e.price_list_id left join users u on u.id=e.published_by where e.item_id=$1 and e.tenant_id=$2 order by e.effective_from desc", [itemId, s.tenantId]);
}
export async function priceLists(db: Db, s: Session) { perm(s, "menu", "V"); return db.query("select * from price_lists where tenant_id=$1 order by name", [s.tenantId]); }

/** Every recipe change is a new version; old bills keep the recipe of their date (BR-MNU-03). */
export async function saveRecipe(db: Db, s: Session, a: { itemId?: string; materialId?: string; lines: { materialId: string; qty: number }[]; yieldQty?: number; wastagePct?: number; effectiveFrom?: string }) {
  return db.tx(async (tx) => {
    perm(s, "menu", "F");
    need(!!a.itemId !== !!a.materialId, "A recipe is for an item or a semi-finished material");
    need(a.lines?.length, "Add at least one ingredient");
    for (const l of a.lines) need(l.qty > 0 && (await q1(tx, "select 1 from materials where id=$1 and tenant_id=$2", [l.materialId, s.tenantId])), "Each ingredient needs a quantity above zero");
    need(new Set(a.lines.map((l) => l.materialId)).size === a.lines.length, "An ingredient appears twice", "duplicate_line");
    if (a.materialId) need(!a.lines.some((l) => l.materialId === a.materialId), "A recipe cannot use itself", "circular");
    const v = (await q1(tx, "select coalesce(max(version),0)+1 n from recipes where tenant_id=$1 and item_id is not distinct from $2 and material_id is not distinct from $3", [s.tenantId, a.itemId ?? null, a.materialId ?? null])).n;
    const id = (await tx.query("insert into recipes(tenant_id,item_id,material_id,version,effective_from,yield_qty,wastage_pct,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning id", [s.tenantId, a.itemId ?? null, a.materialId ?? null, v, a.effectiveFrom ?? new Date().toISOString(), a.yieldQty ?? 1, a.wastagePct ?? 0, s.userId]))[0].id;
    for (const l of a.lines) await tx.query("insert into recipe_lines(recipe_id,material_id,qty) values($1,$2,$3)", [id, l.materialId, l.qty]);
    await audit(tx, s, { action: "recipe_version", entity: "recipe", entityId: id, next: { version: v, lines: a.lines.length } });
    return { id, version: v };
  });
}
export async function recipeFor(db: Db, s: Session, itemId?: string, materialId?: string) {
  perm(s, "menu", "V");
  const rs = await db.query("select * from recipes where tenant_id=$1 and item_id is not distinct from $2 and material_id is not distinct from $3 order by version desc", [s.tenantId, itemId ?? null, materialId ?? null]);
  const out = [];
  for (const r of rs) out.push({ ...r, lines: await db.query("select rl.*, m.name, m.unit, m.last_cost from recipe_lines rl join materials m on m.id=rl.material_id where rl.recipe_id=$1", [r.id]) });
  return out;
}
export async function setTodaysPick(db: Db, s: Session, a: { itemId: string; price: number; serveUntil?: string }) {
  perm(s, "dashboard", "F");
  await db.query("update todays_pick set active=false where tenant_id=$1", [s.tenantId]);
  await db.query("insert into todays_pick(tenant_id,item_id,price,serve_until,set_by) values($1,$2,$3,$4,$5)", [s.tenantId, a.itemId, a.price, a.serveUntil ?? null, s.userId]);
  await audit(db, s, { action: "todays_pick", entity: "menu_item", entityId: a.itemId, next: a });
  return { ok: true };
}
export async function todaysPick(db: Db, s: Session) {
  return q1(db, "select p.*, i.name_en, i.photo from todays_pick p join menu_items i on i.id=p.item_id where p.tenant_id=$1 and p.active order by p.set_at desc limit 1", [s.tenantId]);
}
export async function menuReports(db: Db, s: Session, branchId?: string) {
  perm(s, "menu", "V");
  const b = scopeBranches(s, branchId);
  return {
    engineering: await db.query(`select oi.name, sum(oi.qty)::float sold, round(sum(oi.rate*oi.qty)::numeric,2)::float revenue, round(sum((oi.rate - coalesce(oi.unit_cost,0))*oi.qty)::numeric,2)::float margin
      from order_items oi join orders o on o.id=oi.order_id where o.branch_id = any($1::uuid[]) and o.status='paid' and not oi.cancelled group by oi.name order by sold desc`, [b]),
    priceChanges: await db.query("select i.name_en item, e.price, e.effective_from from price_list_entries e join menu_items i on i.id=e.item_id where e.tenant_id=$1 order by e.effective_from desc limit 50", [s.tenantId]),
  };
}

// ---------------------------------------------------------------- inventory
export async function stores(db: Db, s: Session, branchId?: string) {
  perm(s, "inventory", "V");
  return db.query("select st.*, b.name branch from stores st join branches b on b.id=st.branch_id where st.tenant_id=$1 and st.branch_id = any($2::uuid[]) order by b.name, st.name", [s.tenantId, scopeBranches(s, branchId)]);
}
export async function materials(db: Db, s: Session) { perm(s, "inventory", "V"); return db.query("select * from materials where tenant_id=$1 and active order by name", [s.tenantId]); }
export async function saveMaterial(db: Db, s: Session, a: { id?: string; name: string; unit: string; purchaseUnit?: string; purchaseFactor?: number; perishable?: boolean; semiFinished?: boolean; brandCritical?: boolean; lastCost?: number }) {
  perm(s, "inventory", "E");
  need(a.name?.trim() && a.unit?.trim(), "Enter a name and a unit");
  need((a.purchaseFactor ?? 1) > 0, "Conversion must be above zero");
  try {
    if (a.id) await db.query("update materials set name=$2,unit=$3,purchase_unit=$4,purchase_factor=$5,perishable=$6,semi_finished=$7,brand_critical=$8,last_cost=coalesce($9,last_cost) where id=$1 and tenant_id=$10", [a.id, a.name, a.unit, a.purchaseUnit ?? null, a.purchaseFactor ?? 1, !!a.perishable, !!a.semiFinished, !!a.brandCritical, a.lastCost ?? null, s.tenantId]);
    else a.id = (await db.query("insert into materials(tenant_id,name,unit,purchase_unit,purchase_factor,perishable,semi_finished,brand_critical,last_cost) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id", [s.tenantId, a.name, a.unit, a.purchaseUnit ?? null, a.purchaseFactor ?? 1, !!a.perishable, !!a.semiFinished, !!a.brandCritical, a.lastCost ?? 0]))[0].id;
  } catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("A material with this name exists", "duplicate"); throw e; }
  return { id: a.id };
}
export async function stockOnHand(db: Db, s: Session, branchId: string) {
  perm(s, "inventory", "V", branchId);
  return db.query(`select sl.store_id, st.name store, m.id material_id, m.name, m.unit, sl.qty::float qty, sl.avg_cost::float avg_cost, round((sl.qty*sl.avg_cost)::numeric,2)::float value, sl.reorder_level::float reorder_level, sl.par_level::float par_level,
      case when sl.qty < 0 then 'negative' when sl.qty <= sl.reorder_level then 'low' else 'ok' end flag
    from stock_levels sl join stores st on st.id=sl.store_id join materials m on m.id=sl.material_id where st.branch_id=$1 order by flag desc, m.name`, [branchId]);
}
/** Items at or below reorder level, with a suggested order up to par (AC-INV-03). */
export async function lowStock(db: Db, s: Session, branchId?: string) {
  perm(s, "inventory", "V");
  return db.query(`select st.branch_id, b.name branch, m.id material_id, m.name, m.unit, sl.qty::float qty, sl.reorder_level::float reorder_level, greatest(sl.par_level - sl.qty, 0)::float suggested, sl.store_id
    from stock_levels sl join stores st on st.id=sl.store_id join branches b on b.id=st.branch_id join materials m on m.id=sl.material_id
    where st.branch_id = any($1::uuid[]) and sl.qty <= sl.reorder_level and sl.reorder_level > 0 order by m.name`, [scopeBranches(s, branchId)]);
}
/** Receive stock at a price. Weighted average cost updates (BR-INV-04, AC-PUR-03). */
export async function receiveInto(tx: Db, tenantId: string, storeId: string, materialId: string, qtyBase: number, unitCost: number, o: { expiry?: string | null; batchNo?: string | null; kind?: string; refType?: string; refId?: string; userId?: string | null; reason?: string } = {}) {
  const sl = await q1(tx, "select * from stock_levels where store_id=$1 and material_id=$2 for update", [storeId, materialId]);
  const avg = weightedAvg(sl?.qty ?? 0, sl?.avg_cost ?? 0, qtyBase, unitCost);
  if (sl) await tx.query("update stock_levels set qty=qty+$3, avg_cost=$4 where store_id=$1 and material_id=$2", [storeId, materialId, qtyBase, avg]);
  else await tx.query("insert into stock_levels(tenant_id,store_id,material_id,qty,avg_cost) values($1,$2,$3,$4,$5)", [tenantId, storeId, materialId, qtyBase, avg]);
  await tx.query("update materials set last_cost=$2 where id=$1", [materialId, unitCost]);
  await tx.query("insert into stock_batches(tenant_id,store_id,material_id,batch_no,qty,cost,expiry) values($1,$2,$3,$4,$5,$6,$7)", [tenantId, storeId, materialId, o.batchNo ?? null, qtyBase, unitCost, o.expiry ?? null]);
  await tx.query("insert into stock_moves(tenant_id,store_id,material_id,qty,unit_cost,kind,reason,ref_type,ref_id,by_user) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [tenantId, storeId, materialId, qtyBase, unitCost, o.kind ?? "receipt", o.reason ?? null, o.refType ?? null, o.refId ?? null, o.userId ?? null]);
  return avg;
}
export async function issueToKitchen(db: Db, s: Session, a: { fromStoreId: string; toStoreId: string; lines: { materialId: string; qty: number }[] }) {
  return db.tx(async (tx) => {
    const f = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.fromStoreId, s.tenantId]); const t = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.toStoreId, s.tenantId]);
    need(f && t && f.branch_id === t.branch_id && f.id !== t.id, "Stores must be two different stores of one branch", "bad_store");
    perm(s, "inventory", "E", f.branch_id);
    for (const l of a.lines) {
      need(l.qty > 0, "Quantity must be above zero");
      const sl = await q1(tx, "select avg_cost, qty from stock_levels where store_id=$1 and material_id=$2", [f.id, l.materialId]);
      need(sl && sl.qty >= l.qty - 0.0001, "Not enough stock in the store to issue that quantity", "insufficient");
      await consume(tx, s.tenantId, [f], l.materialId, l.qty, "issue", "issue", t.id, s.userId, `Issued to ${t.name}`, f.id);
      await receiveInto(tx, s.tenantId, t.id, l.materialId, l.qty, sl.avg_cost, { kind: "issue", refType: "issue", refId: f.id, userId: s.userId, reason: `Issued from ${f.name}` });
    }
    await audit(tx, s, { action: "stock_issue", branchId: f.branch_id, entity: "store", entityId: t.id, next: { lines: a.lines.length } });
    return { ok: true };
  });
}
export const WASTAGE_REASONS = ["spoiled", "over_cooked", "cancelled_after_cooking", "staff_meal", "expired", "spillage"] as const;
export async function recordWastage(db: Db, s: Session, a: { storeId: string; materialId: string; qty: number; reason: string; note?: string }) {
  return db.tx(async (tx) => {
    const st = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.storeId, s.tenantId]);
    if (!st) throw notFound("Store not found");
    perm(s, "inventory", "E", st.branch_id);
    need((WASTAGE_REASONS as readonly string[]).includes(a.reason), "Choose a wastage reason", "bad_reason");
    need(a.qty > 0, "Quantity must be above zero");
    await consume(tx, s.tenantId, [st], a.materialId, a.qty, "wastage", "wastage", st.id, s.userId, `${a.reason}${a.note ? ": " + a.note : ""}`, st.id);
    await audit(tx, s, { action: "wastage", branchId: st.branch_id, entity: "material", entityId: a.materialId, reason: a.reason, next: { qty: a.qty } });
    return { ok: true };
  });
}
/** Transfers stay in transit until the receiver confirms quantities (BR-INV-03, AC-INV-02). */
export async function createTransfer(db: Db, s: Session, a: { fromStoreId: string; toStoreId: string; lines: { materialId: string; qty: number }[]; challan?: string }) {
  return db.tx(async (tx) => {
    const f = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.fromStoreId, s.tenantId]); const t = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.toStoreId, s.tenantId]);
    need(f && t && f.id !== t.id, "Choose two different stores", "bad_store");
    perm(s, "inventory", "E", f.branch_id);
    need(a.lines?.length, "Add at least one item");
    const no = `TR/${new Date().getFullYear()}/${String((await q1(tx, "select count(*)::int+1 n from transfers where tenant_id=$1", [s.tenantId])).n).padStart(4, "0")}`;
    const tr = (await tx.query("insert into transfers(tenant_id,no,from_store,to_store,challan,sent_by) values($1,$2,$3,$4,$5,$6) returning *", [s.tenantId, no, f.id, t.id, a.challan ?? no, s.userId]))[0];
    for (const l of a.lines) {
      need(l.qty > 0, "Quantity must be above zero");
      const sl = await q1(tx, "select avg_cost from stock_levels where store_id=$1 and material_id=$2", [f.id, l.materialId]);
      const out = await consume(tx, s.tenantId, [f], l.materialId, l.qty, "transfer_out", "transfer", tr.id, s.userId, `Transfer ${no} to ${t.name}`, f.id);
      await tx.query("insert into transfer_lines(transfer_id,material_id,qty_sent,unit_cost) values($1,$2,$3,$4)", [tr.id, l.materialId, l.qty, sl?.avg_cost ?? out.cost]);
    }
    await audit(tx, s, { action: "transfer_send", branchId: f.branch_id, entity: "transfer", entityId: tr.id });
    return tr;
  });
}
export async function confirmTransfer(db: Db, s: Session, transferId: string, received: { materialId: string; qty: number }[]) {
  return db.tx(async (tx) => {
    const tr = await q1(tx, "select * from transfers where id=$1 and tenant_id=$2 for update", [transferId, s.tenantId]);
    if (!tr) throw notFound("Transfer not found");
    const to = await q1(tx, "select * from stores where id=$1", [tr.to_store]);
    perm(s, "inventory", "E", to.branch_id);
    need(tr.status === "in_transit", "This transfer is already received", "not_in_transit");
    let short = false;
    for (const l of await tx.query("select * from transfer_lines where transfer_id=$1", [transferId])) {
      const q = received.find((x) => x.materialId === l.material_id)?.qty ?? 0;
      need(q >= 0 && q <= l.qty_sent + 0.0001, "Received quantity cannot exceed what was sent", "over_receipt");
      if (q < l.qty_sent - 0.0001) short = true;
      await tx.query("update transfer_lines set qty_received=$2 where id=$1", [l.id, q]);
      if (q > 0) await receiveInto(tx, s.tenantId, tr.to_store, l.material_id, q, l.unit_cost, { kind: "transfer_in", refType: "transfer", refId: transferId, userId: s.userId, reason: `Transfer ${tr.no}` });
    }
    await tx.query("update transfers set status=$2, received_by=$3, received_at=now() where id=$1", [transferId, short ? "short" : "received", s.userId]);
    await audit(tx, s, { action: "transfer_receive", branchId: to.branch_id, entity: "transfer", entityId: transferId, next: { short } });
    return { status: short ? "short" : "received" };
  });
}
export async function listTransfers(db: Db, s: Session, branchId?: string) {
  perm(s, "inventory", "V");
  return db.query(`select t.*, f.name from_name, ft.name to_name, (select json_agg(json_build_object('material', m.name, 'sent', l.qty_sent, 'received', l.qty_received, 'unit', m.unit, 'materialId', l.material_id)) from transfer_lines l join materials m on m.id=l.material_id where l.transfer_id=t.id) lines
    from transfers t join stores f on f.id=t.from_store join stores ft on ft.id=t.to_store where t.tenant_id=$1 and (f.branch_id = any($2::uuid[]) or ft.branch_id = any($2::uuid[])) order by t.sent_at desc limit 100`, [s.tenantId, scopeBranches(s, branchId)]);
}
/** Count: variance is expected minus counted (AC-INV-01); stock changes only after a manager approves (BR-INV-02). */
export async function submitCount(db: Db, s: Session, a: { storeId: string; kind?: "daily" | "monthly"; lines: { materialId: string; counted: number }[] }) {
  return db.tx(async (tx) => {
    const st = await q1(tx, "select * from stores where id=$1 and tenant_id=$2", [a.storeId, s.tenantId]);
    if (!st) throw notFound("Store not found");
    perm(s, "inventory", "E", st.branch_id);
    need(a.lines?.length, "Count at least one item");
    const c = (await tx.query("insert into stock_counts(tenant_id,store_id,kind,counted_by) values($1,$2,$3,$4) returning *", [s.tenantId, st.id, a.kind ?? "daily", s.userId]))[0];
    const out = [];
    for (const l of a.lines) {
      need(l.counted >= 0 && Number.isFinite(l.counted), "Counted quantity cannot be negative", "bad_count");
      const sl = await q1(tx, "select qty, avg_cost from stock_levels where store_id=$1 and material_id=$2", [st.id, l.materialId]);
      const expected = sl?.qty ?? 0; const variance = Math.round((expected - l.counted) * 10000) / 10000;
      await tx.query("insert into stock_count_lines(count_id,material_id,expected,counted,variance,value) values($1,$2,$3,$4,$5,$6)", [c.id, l.materialId, expected, l.counted, variance, r2(variance * (sl?.avg_cost ?? 0))]);
      out.push({ materialId: l.materialId, expected, counted: l.counted, variance });
    }
    return { countId: c.id, lines: out };
  });
}
export async function approveCount(db: Db, s: Session, countId: string, a: { reason: string; approvalPin?: string; reject?: boolean }) {
  return db.tx(async (tx) => {
    const c = await q1(tx, "select c.*, st.branch_id from stock_counts c join stores st on st.id=c.store_id where c.id=$1 and c.tenant_id=$2 for update of c", [countId, s.tenantId]);
    if (!c) throw notFound("Count not found");
    perm(s, "inventory", "A", c.branch_id);
    need(c.status === "pending", "This count is already decided", "decided");
    const approver = await requireApproval(tx, s, c.branch_id, { kind: "stock_adjust" }, a.approvalPin, a.reason);      // BR-INV-02, BR-ROLE-01
    if (!a.reject) {
      for (const l of await tx.query("select * from stock_count_lines where count_id=$1", [countId])) {
        if (Math.abs(l.variance) < 0.0001) continue;
        await tx.query("update stock_levels set qty=$3 where store_id=$1 and material_id=$2", [c.store_id, l.material_id, l.counted]);
        await tx.query("insert into stock_moves(tenant_id,store_id,material_id,qty,unit_cost,kind,reason,ref_type,ref_id,by_user) values($1,$2,$3,$4,0,'count_adj',$5,'count',$6,$7)", [s.tenantId, c.store_id, l.material_id, -l.variance, a.reason, countId, s.userId]);
        if (Math.abs(l.value) > 500) await raise(tx, s.tenantId, c.branch_id, "stock_variance", `Count variance worth ₹${Math.abs(l.value)}`, `cnt-${countId}-${l.material_id}`);
      }
    }
    await tx.query("update stock_counts set status=$2, approved_by=$3, reason=$4 where id=$1", [countId, a.reject ? "rejected" : "approved", approver, a.reason]);
    await audit(tx, s, { action: a.reject ? "count_rejected" : "count_approved", branchId: c.branch_id, entity: "stock_count", entityId: countId, reason: a.reason, approverId: approver });
    return { ok: true };
  });
}
export async function countSheet(db: Db, s: Session, storeId: string) {
  const st = await q1(db, "select * from stores where id=$1 and tenant_id=$2", [storeId, s.tenantId]);
  if (!st) throw notFound("Store not found");
  perm(s, "inventory", "V", st.branch_id);
  return db.query("select m.id material_id, m.name, m.unit, sl.qty::float expected from stock_levels sl join materials m on m.id=sl.material_id where sl.store_id=$1 order by (m.name in ('Milk','Ghee','Coffee powder','Dosa batter','Idli batter')) desc, m.name", [storeId]);
}
export async function counts(db: Db, s: Session, branchId?: string) {
  perm(s, "inventory", "V");
  const cs = await db.query("select c.*, st.name store, b.name branch, u.name counted_by_name from stock_counts c join stores st on st.id=c.store_id join branches b on b.id=st.branch_id left join users u on u.id=c.counted_by where c.tenant_id=$1 and st.branch_id = any($2::uuid[]) order by c.count_date desc, c.id desc limit 30", [s.tenantId, scopeBranches(s, branchId)]);
  for (const c of cs as any[]) c.lines = await db.query("select l.*, m.name, m.unit from stock_count_lines l join materials m on m.id=l.material_id where l.count_id=$1", [c.id]);
  return cs;
}
export async function inventoryReports(db: Db, s: Session, branchId?: string) {
  perm(s, "inventory", "V");
  const b = scopeBranches(s, branchId);
  return {
    consumption: await db.query("select m.name, m.unit, sum(-mv.qty)::float qty from stock_moves mv join stores st on st.id=mv.store_id join materials m on m.id=mv.material_id where st.branch_id = any($1::uuid[]) and mv.kind='sale' and mv.at::date >= current_date - 7 group by m.name, m.unit order by qty desc", [b]),
    wastage: await db.query("select m.name, mv.reason, sum(-mv.qty)::float qty, round(sum(-mv.qty*mv.unit_cost)::numeric,2)::float value from stock_moves mv join stores st on st.id=mv.store_id join materials m on m.id=mv.material_id where st.branch_id = any($1::uuid[]) and mv.kind='wastage' and mv.at::date >= current_date - 30 group by m.name, mv.reason order by value desc", [b]),
    nearExpiry: await db.query("select m.name, sb.batch_no, sb.qty::float qty, sb.expiry from stock_batches sb join stores st on st.id=sb.store_id join materials m on m.id=sb.material_id where st.branch_id = any($1::uuid[]) and sb.qty>0 and sb.expiry is not null and sb.expiry <= current_date + 7 order by sb.expiry", [b]),
    foodCost: await q1(db, "select round(coalesce(sum(oi.unit_cost*oi.qty),0)::numeric,2)::float cost, round(coalesce(sum(oi.rate*oi.qty),0)::numeric,2)::float sales from order_items oi join orders o on o.id=oi.order_id where o.branch_id = any($1::uuid[]) and o.status='paid' and not oi.cancelled and o.business_date = current_date", [b]),
  };
}

/** Quick photo change from the billing screen. Same menu edit right as the full item form; the change is logged. */
export async function setPhoto(db: Db, s: Session, a: { itemId: string; photo: string }) {
  perm(s, "menu", "E");
  need(/^\/api\/media\/[0-9a-f-]{36}$/.test(a.photo ?? ""), "Use a picture uploaded here", "bad_photo");
  const it = await q1(db, "select id, photo from menu_items where id=$1 and tenant_id=$2", [a.itemId, s.tenantId]);
  if (!it) throw notFound("Dish not found");
  await db.query("update menu_items set photo=$2 where id=$1", [a.itemId, a.photo]);
  await audit(db, s, { action: "menu_photo", entity: "menu_item", entityId: a.itemId, old: { photo: it.photo }, next: { photo: a.photo } });
  return { ok: true };
}

export async function stations(db: Db, s: Session) { perm(s, "menu", "V"); return kitchenStations(db, s.tenantId); }
