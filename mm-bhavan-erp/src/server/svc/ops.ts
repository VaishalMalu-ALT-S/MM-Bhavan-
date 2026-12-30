// Floor and tables (Module 3), Kitchen Display (Module 9), offline bill blocks and sync (AC-POS-02).
import type { Db } from "../db.ts";
import { audit, require as perm, assertBranch, levelFor, RANK, denied, type Session, type Module } from "../core.ts";
import { ticketColour, financialYear } from "../../lib/billing.ts";
import { publish } from "../bus.ts";
import { q1, need, bad, conflict, notFound, loadTenant, loadBranch, AppError } from "./common.ts";
import * as msg from "./notify.ts";
import { sweep, annotate, resForBranch } from "./seating.ts";
import { saveOrder, sendKot, generateBill, payOrder, bump, event, type OrderIn, type PayIn } from "./orders.ts";

// ---------------------------------------------------------------- floor
export async function floorState(db: Db, s: Session, branchId: string) {
  perm(s, "floor", "V", branchId);
  const tenant = await loadTenant(db, s.tenantId);
  if (levelOk(s, branchId)) await sweep(db, s, branchId);
  const tables = await db.query(`select t.*, a.name area, u.name captain_name,
      (select json_build_object('id', o.id, 'total', o.total, 'billNo', o.bill_no, 'status', o.status, 'items', (select count(*)::int from order_items i where i.order_id=o.id and not i.cancelled), 'unpaid', o.total - coalesce((select sum(p.amount) from payments p where p.order_id=o.id and p.status='confirmed'),0))
         from orders o where o.table_id=t.id and o.status not in ('paid','cancelled','refunded') order by o.created_at desc limit 1) as "order"
    from dining_tables t join floor_areas a on a.id=t.area_id left join users u on u.id=t.captain_id where t.branch_id=$1 order by a.sort, t.name`, [branchId]);
  const { res, rules } = await resForBranch(db, branchId);
  return {
    areas: await db.query("select * from floor_areas where branch_id=$1 order by sort", [branchId]),
    rules, tables: annotate(tables, res, rules, tenant.reserve_hold_min),   // BR-FLR-04: a free table is held before the booking
  };
}
const levelOk = (s: Session, branchId: string) => { try { perm(s, "floor", "E", branchId); return true; } catch { return false; } };

const NEXT: Record<string, string[]> = {
  free: ["seated", "reserved"], reserved: ["seated", "free"], seated: ["ordered"], ordered: ["served"], served: ["bill_printed"], bill_printed: ["paid"], paid: ["needs_cleaning"], needs_cleaning: ["free"],
};
export async function setTableStatus(db: Db, s: Session, tableId: string, status: string, a: { covers?: number } = {}) {
  return db.tx(async (tx) => {
    const t = await q1(tx, "select * from dining_tables where id=$1 and tenant_id=$2 for update", [tableId, s.tenantId]);
    if (!t) throw notFound("Table not found");
    perm(s, "floor", "E", t.branch_id);
    need(!t.merged_into, "This table is joined to another table. Change the status of the main table instead.", "joined");
    const open = await q1(tx, "select id, bill_no, total from orders where table_id=$1 and status not in ('paid','cancelled','refunded') limit 1", [tableId]);
    if (status === "free" && open) throw conflict(`The bill for this table (${open.bill_no ?? "not yet billed"}) is unpaid, so the table cannot be freed`, "unpaid_bill");   // BR-FLR-02, AC-FLR-03
    need(status === "free" || NEXT[t.status]?.includes(status), `A ${t.status.replace("_", " ")} table cannot become ${status.replace("_", " ")}`, "bad_transition");
    if (status === "seated") { need(a.covers && a.covers > 0 && a.covers <= 50, "Enter the number of guests", "covers"); }
    await tx.query("update dining_tables set status=$2, covers=$3, seated_at=$4 where id=$1", [tableId, status, status === "free" ? null : a.covers ?? t.covers, status === "free" ? null : status === "seated" ? new Date().toISOString() : t.seated_at]);
    if (status === "needs_cleaning" || status === "free") await tx.query("update dining_tables set captain_id=null where id=$1 and $2='free'", [tableId, status]);
    await audit(tx, s, { action: "table_status", branchId: t.branch_id, entity: "table", entityId: tableId, old: { status: t.status }, next: { status } });
    publish({ tenantId: s.tenantId, branchId: t.branch_id, type: "table", data: { id: tableId } });
    return { ok: true };
  });
}
export async function assignCaptain(db: Db, s: Session, tableId: string, captainId: string | null) {
  const t = await q1(db, "select * from dining_tables where id=$1 and tenant_id=$2", [tableId, s.tenantId]);
  if (!t) throw notFound("Table not found");
  perm(s, "floor", "E", t.branch_id);
  if (captainId) need(await q1(db, "select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=$1 and r.key='captain' and (ur.branch_id=$2 or r.level in ('tenant'))", [captainId, t.branch_id]), "That person is not a captain of this branch", "bad_captain");
  await db.query("update dining_tables set captain_id=$2 where id=$1", [tableId, captainId]);
  publish({ tenantId: s.tenantId, branchId: t.branch_id, type: "table", data: { id: tableId } });
  return { ok: true };
}
// ---------------------------------------------------------------- kitchen
const SLUG = /^[a-z0-9][a-z0-9_-]{1,23}$/;
export const stationSlug = (v: string) => String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);
const titleOf = (k: string) => k.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
/** Kitchen sections come from the menu and the registered kitchen screens, not from a fixed list. */
export async function kitchenStations(db: Db, tenantId: string) {
  const rows = await db.query(`select station from (select station from menu_items where tenant_id=$1
      union select station from devices where tenant_id=$1 and kind='kds' and station is not null) x where station is not null and station<>'none' group by station order by station`, [tenantId]);
  return rows.map((r) => ({ id: r.station as string, label: titleOf(r.station) }));
}
/** Sections for one branch's screen. The busiest section comes first so the screen opens where the work is. */
export async function stationList(db: Db, s: Session, branchId: string) {
  perm(s, "kds", "V", branchId);
  const [all, busy] = await Promise.all([kitchenStations(db, s.tenantId),
    db.query("select k.station, count(*)::int n from kots k join orders o on o.id=k.order_id where k.branch_id=$1 and k.status in ('new','started') and o.status<>'cancelled' group by k.station", [branchId])]);
  const n = (id: string) => busy.find((b) => b.station === id)?.n ?? 0;
  return all.map((x) => ({ ...x, waiting: n(x.id) })).sort((p, q) => q.waiting - p.waiting || p.label.localeCompare(q.label));
}
/** True when any one of the listed permissions is held. */
function anyPerm(s: Session, branch: string, opts: [Module, "V" | "E"][], msg: string) {
  if (!opts.some(([m, l]) => RANK[levelFor(s, m, branch)] >= RANK[l])) throw denied(msg);
}
export async function kdsTickets(db: Db, s: Session, branchId: string, station: string) {
  perm(s, "kds", "V", branchId);
  need(SLUG.test(station ?? ""), "Unknown kitchen section", "bad_station");
  // Live tickets, plus tickets of orders cancelled while cooking until the cook acknowledges (BR-KDS-02: stop cooking).
  const kots = await db.query(`select k.*, o.token_no, o.channel, o.table_id, o.status order_status, t.name table_name, o.notes order_notes, u.name taken_name,
       exists (select 1 from kots e where e.order_id=k.order_id and e.created_at < k.created_at) follow_up
     from kots k join orders o on o.id=k.order_id left join dining_tables t on t.id=o.table_id left join users u on u.id=k.taken_by
     where k.branch_id=$1 and k.station=$2 and ((k.status in ('new','started') and o.status<>'cancelled') or (o.status='cancelled' and k.status in ('new','started') and not k.ack_cancel))
     order by (o.status='cancelled') desc, k.rush desc, k.created_at`, [branchId, station]);
  const items = kots.length ? await db.query("select * from order_items where kot_id = any($1::uuid[]) order by name", [kots.map((k) => k.id)]) : [];
  const now = Date.now();
  return kots.map((k) => {
    const its = items.filter((i) => i.kot_id === k.id);
    const target = Math.max(60, ...its.filter((i) => !i.cancelled).map((i) => i.prep_secs ?? 300));
    const age = Math.floor((now - new Date(k.created_at).getTime()) / 1000);
    return { id: k.id, no: k.no, orderId: k.order_id, status: k.status, rush: k.rush, recalled: k.recalled, channel: k.channel, table: k.table_name, token: k.token_no, notes: k.order_notes, ageSecs: age, targetSecs: target, colour: ticketColour(age, target),
      orderCancelled: k.order_status === "cancelled", followUp: !!k.follow_up, takenBy: k.taken_by, takenName: k.taken_name, takenAt: k.taken_at, mine: k.taken_by === s.userId,
      items: its.map((i) => ({ id: i.id, name: i.name, qty: i.qty, variant: i.variant, notes: i.notes, status: i.kitchen_status, cancelled: i.cancelled })) };
  });
}
/** All-day counts of pending items for a station (for example 14 Masala Dosa waiting). */
export async function allDay(db: Db, s: Session, branchId: string, station: string) {
  perm(s, "kds", "V", branchId);
  return db.query("select oi.name, sum(oi.qty)::float qty from order_items oi join orders o on o.id=oi.order_id where o.branch_id=$1 and oi.station=$2 and oi.kitchen_status in ('new','started') and not oi.cancelled and o.status<>'cancelled' group by oi.name order by qty desc", [branchId, station]);
}
export async function passScreen(db: Db, s: Session, branchId: string) {
  perm(s, "kds", "V", branchId);
  return db.query(`select k.id, k.no, k.station, k.ready_at, k.called_at, k.call_count, o.token_no, o.channel, t.name table_name, c.name guest from kots k join orders o on o.id=k.order_id left join dining_tables t on t.id=o.table_id left join customers c on c.id=o.customer_id where k.branch_id=$1 and k.status='ready' and o.status<>'cancelled' order by k.ready_at desc limit 40`, [branchId]);
}

async function refreshKot(tx: Db, s: Session, kotId: string) {
  const k = await q1(tx, "select * from kots where id=$1", [kotId]);
  const items = await tx.query("select kitchen_status st, cancelled from order_items where kot_id=$1", [kotId]);
  const live = items.filter((i) => !i.cancelled);
  const st = !live.length ? "served" : live.every((i) => i.st === "served") ? "served" : live.every((i) => i.st === "ready" || i.st === "served") ? "ready" : live.some((i) => i.st === "started" || i.st === "ready") ? "started" : "new";
  await tx.query("update kots set status=$2, ready_at = case when $2 in ('ready','served') then coalesce(ready_at, now()) else null end, served_at = case when $2='served' then now() else null end where id=$1", [kotId, st]);
  const o = await q1(tx, "select * from orders where id=$1", [k.order_id]);
  const all = await tx.query("select kitchen_status st from order_items where order_id=$1 and not cancelled and kitchen_status<>'unsent'", [k.order_id]);
  if (all.length && all.every((i) => i.st === "served")) { await bump(tx, o, "served", s.userId, "All items served"); if (o.table_id) await tx.query("update dining_tables set status='served' where id=$1 and status in ('ordered','seated')", [o.table_id]); }
  else if (all.length && all.every((i) => i.st === "ready" || i.st === "served")) await bump(tx, o, "ready", s.userId, "Kitchen marked the order ready");
  const lab = await q1(tx, "select t.name tname, o2.token_no from orders o2 left join dining_tables t on t.id=o2.table_id where o2.id=$1", [k.order_id]);
  publish({ tenantId: s.tenantId, branchId: k.branch_id, type: "kot", data: { kotId, status: st, ready: st === "ready", station: k.station, label: lab?.tname ? `Table ${lab.tname}` : lab?.token_no ? `Token ${lab.token_no}` : "An order" } });
  return st;
}
export async function kdsAction(db: Db, s: Session, a: { kotId?: string; itemId?: string; action: "start" | "ready" | "serve" | "recall" | "rush" | "take" | "release" | "call" | "dismiss"; force?: boolean }) {
  const sent: { to?: any } = {};
  const out = await db.tx(async (tx) => {
    const kotId = a.kotId ?? (await q1(tx, "select kot_id from order_items where id=$1 and tenant_id=$2", [a.itemId, s.tenantId]))?.kot_id;
    const k = await q1(tx, "select * from kots where id=$1 and tenant_id=$2 for update", [kotId, s.tenantId]);
    if (!k) throw notFound("Order not found in the kitchen");
    const COOK = "Only kitchen staff can start or finish dishes. Managers can mark an order urgent or bring it back.";
    const FLOOR = "Only kitchen, floor or billing staff can do this";
    if (["take", "start", "ready", "dismiss"].includes(a.action)) anyPerm(s, k.branch_id, [["cook", "E"]], COOK);
    else if (["serve", "call"].includes(a.action)) anyPerm(s, k.branch_id, [["cook", "E"], ["floor", "E"], ["pos", "E"], ["kds", "E"]], FLOOR);
    else anyPerm(s, k.branch_id, [["cook", "E"], ["kds", "E"]], "Only a kitchen supervisor can do this");   // urgent, free up, bring back
    const o = await q1(tx, "select * from orders where id=$1", [k.order_id]);
    if (a.action === "dismiss") { await tx.query("update kots set ack_cancel=true where id=$1", [kotId]); return { status: k.status }; }
    need(o.status !== "cancelled", "This order was cancelled. Stop cooking and remove it from the screen.", "order_cancelled");
    const scope = a.itemId ? "id=$1" : "kot_id=$1"; const ref = a.itemId ?? kotId;
    const meName = (await q1(tx, "select name from users where id=$1", [s.userId]))?.name;
    if (a.action === "take") {
      if (k.taken_by && k.taken_by !== s.userId && !a.force) throw conflict(`${(await q1(tx, "select name from users where id=$1", [k.taken_by]))?.name ?? "Someone"} is already cooking this. Use Take over if they have left.`, "already_taken");
      need(["new", "started"].includes(k.status), "This order is already finished in the kitchen", "ticket_done");
      await tx.query("update kots set taken_by=$2, taken_at=now() where id=$1", [kotId, s.userId]);
      await event(tx, s.tenantId, k.order_id, s.userId, null, null, `${meName ?? "Cook"} took ${k.station} order ${k.no}`);
      return { status: k.status };
    }
    if (a.action === "release") { await tx.query("update kots set taken_by=null, taken_at=null where id=$1", [kotId]); return { status: k.status }; }
    if (a.action === "call") {
      need(k.status === "ready", "Mark the order ready before calling", "not_ready");
      if (k.called_at && Date.now() - new Date(k.called_at).getTime() < 20000) throw conflict("Already called a moment ago", "call_too_soon");
      await tx.query("update kots set called_at=now(), call_count=call_count+1 where id=$1", [kotId]);
      const cust = o.customer_id ? await q1(tx, "select name, phone from customers where id=$1", [o.customer_id]) : null;
      const tname = o.table_id ? (await q1(tx, "select name from dining_tables where id=$1", [o.table_id]))?.name : null;
      const label = tname ? `Table ${tname}` : o.token_no ? `Token ${o.token_no}` : "An order";
      publish({ tenantId: s.tenantId, branchId: k.branch_id, type: "kot", data: { kotId, status: "ready", call: true, label, station: k.station } });
      await event(tx, s.tenantId, k.order_id, s.userId, null, null, `Kitchen called for pickup (${k.station} order ${k.no})`);
      if (!tname && cust?.phone) sent.to = { branchId: k.branch_id, phone: cust.phone, name: cust.name || "Guest", token: o.token_no, ref: kotId };
      return { status: k.status, called: label };
    }
    if (a.action === "start") {
      need(["new", "started"].includes(k.status) || !!a.itemId, "This order is already finished in the kitchen", "ticket_done");
      await tx.query(`update order_items set kitchen_status='started', started_at=coalesce(started_at, now()) where ${scope} and not cancelled and kitchen_status='new'`, [ref]);
      if (!k.taken_by) await tx.query("update kots set taken_by=$2, taken_at=now() where id=$1", [kotId, s.userId]);
    } else if (a.action === "ready") {
      await tx.query(`update order_items set kitchen_status='ready', ready_at=now(), started_at=coalesce(started_at, now()) where ${scope} and not cancelled and kitchen_status in ('new','started')`, [ref]);
    } else if (a.action === "serve") {
      need(["ready", "served"].includes(k.status) || !!a.itemId, "This order is not ready yet", "not_ready");
      await tx.query(`update order_items set kitchen_status='served' where ${scope} and not cancelled and kitchen_status='ready'`, [ref]);
    } else if (a.action === "recall") {                                           // recall a ticket bumped by mistake
      need(["ready", "served"].includes(k.status), "Only a finished order can be brought back", "not_finished");
      need(!["paid", "refunded"].includes(o.status), "This order is already paid. Make a new order instead.", "order_closed");
      await tx.query("update order_items set kitchen_status='started', ready_at=null where kot_id=$1 and not cancelled and kitchen_status in ('ready','served')", [kotId]);
      await tx.query("update kots set recalled=true, taken_by=$2, taken_at=now(), called_at=null where id=$1", [kotId, s.userId]);
    } else if (a.action === "rush") { await tx.query("update kots set rush=true where id=$1", [kotId]); await tx.query("update orders set rush=true where id=$1", [k.order_id]); }
    const st = await refreshKot(tx, s, kotId);
    if (["ready", "serve"].includes(a.action) && st !== "new" && st !== "started") await tx.query("update kots set taken_by=coalesce(taken_by,$2) where id=$1", [kotId, s.userId]);
    await event(tx, s.tenantId, k.order_id, s.userId, null, null, `Kitchen ${a.action} (${k.station} order ${k.no})`);
    return { status: st };
  });
  if (sent.to) await msg.send(db, { tenantId: s.tenantId, branchId: sent.to.branchId, phone: sent.to.phone, template: "order_ready", vars: { name: sent.to.name, token: sent.to.token }, ref: sent.to.ref });
  return out;
}
export async function kdsHistory(db: Db, s: Session, branchId: string, station?: string) {
  perm(s, "kds", "V", branchId);
  return db.query("select k.id, k.no, k.status, k.station, k.ready_at, o.token_no, (select t.name from dining_tables t where t.id=o.table_id) table_name, (select string_agg(i.qty::int || ' x ' || i.name, ', ') from order_items i where i.kot_id=k.id and not i.cancelled) items from kots k join orders o on o.id=k.order_id where k.branch_id=$1 and ($2::text is null or k.station=$2) and k.status in ('ready','served') and o.status not in ('paid','refunded','cancelled') and k.created_at::date = current_date order by k.ready_at desc nulls last limit 30", [branchId, station ?? null]);
}

// ---------------------------------------------------------------- offline billing
/** A device reserves a block of bill numbers from its counter's series before it goes offline (BR-POS-01). */
export async function reserveBillBlock(db: Db, s: Session, a: { counterId: string; deviceId?: string; size?: number }) {
  return db.tx(async (tx) => {
    const c = await q1(tx, "select * from counters where id=$1 and tenant_id=$2", [a.counterId, s.tenantId]);
    if (!c) throw notFound("Counter not found");
    perm(s, "pos", "E", c.branch_id);
    const tenant = await loadTenant(tx, s.tenantId);
    const size = Math.min(Math.max(a.size ?? tenant.reserve_block_size, 1), 1000);
    const deviceId = a.deviceId ?? s.deviceId ?? (await q1(tx, "select id from devices where counter_id=$1 and kind='pos' limit 1", [a.counterId]))?.id;
    need(deviceId, "This counter has no registered POS device", "no_device");
    const fy = financialYear(new Date(), tenant.fy_start_month);
    const from = (await q1(tx, "select next_bill_no($1,$2,$3) n", [a.counterId, fy, size])).n;
    const b = (await tx.query("insert into bill_blocks(tenant_id,branch_id,counter_id,device_id,fy,from_no,to_no) values($1,$2,$3,$4,$5,$6,$7) returning *", [s.tenantId, c.branch_id, a.counterId, deviceId, fy, from, from + size - 1]))[0];
    return { blockId: b.id, fy, from, to: from + size - 1, prefix: c.bill_prefix };
  });
}
export type OfflineOrder = { offlineId: string; blockId: string; seq: number; at: string; order: OrderIn; sendKot?: boolean; payments: PayIn[] };
/** Replay one bill that was made offline. Idempotent on offlineId, so a retry never makes a duplicate. */
export async function syncOfflineOrder(db: Db, s: Session, p: OfflineOrder) {
  const dup = await q1(db, "select id, bill_no, status from orders where tenant_id=$1 and offline_id=$2", [s.tenantId, p.offlineId]);
  if (dup) return { offlineId: p.offlineId, orderId: dup.id, billNo: dup.bill_no, status: dup.status, duplicate: true };
  const blk = await q1(db, "select * from bill_blocks where id=$1 and tenant_id=$2", [p.blockId, s.tenantId]);
  need(blk, "Unknown bill block", "bad_block");
  need(p.seq >= blk.from_no && p.seq <= blk.to_no, "Bill number is outside the block reserved for this device", "seq_out_of_block");
  need(!blk.used.includes(p.seq), "That bill number was already used", "seq_used");
  const taken = await q1(db, "select 1 from orders where branch_id=$1 and bill_fy=$2 and bill_seq=$3 and counter_id=$4", [blk.branch_id, blk.fy, p.seq, blk.counter_id]);
  need(!taken, "That bill number was already used", "seq_used");
  const saved = await saveOrder(db, s, { ...p.order, branchId: blk.branch_id, counterId: blk.counter_id, offlineId: p.offlineId, at: p.at });
  const id = saved.order.id;
  if (p.sendKot !== false) await sendKot(db, s, id).catch((e: any) => { if (e.code !== "nothing_to_send") throw e; });
  const billed = await generateBill(db, s, id, { seq: p.seq, fy: blk.fy });
  await db.query("update bill_blocks set used = array_append(used, $2) where id=$1", [p.blockId, p.seq]);
  let status = billed.status;
  if (p.payments?.length) status = (await payOrder(db, s, id, p.payments)).order.status;
  return { offlineId: p.offlineId, orderId: id, billNo: billed.bill_no, status, duplicate: false };
}
export async function syncBatch(db: Db, s: Session, list: OfflineOrder[]) {
  const results: any[] = [];
  for (const o of [...list].sort((a, b) => a.seq - b.seq)) {
    try { results.push(await syncOfflineOrder(db, s, o)); }
    catch (e: any) { results.push({ offlineId: o.offlineId, error: e.message, code: e.code ?? "error" }); }   // one failure never blocks the rest
  }
  return results;
}
/** Close a block: unused numbers are returned when they are at the tail of the series, else recorded as void so the series stays accounted for. */
export async function releaseBlock(db: Db, s: Session, blockId: string) {
  return db.tx(async (tx) => {
    const b = await q1(tx, "select * from bill_blocks where id=$1 and tenant_id=$2 for update", [blockId, s.tenantId]);
    if (!b) throw notFound("Block not found");
    perm(s, "pos", "E", b.branch_id);
    need(b.status === "open", "Block already settled", "settled");
    const unused: number[] = [];
    for (let n = b.from_no; n <= b.to_no; n++) if (!b.used.includes(n)) unused.push(n);
    const series = await q1(tx, "select next_no from bill_series where counter_id=$1 and fy=$2 for update", [b.counter_id, b.fy]);
    let returned = 0, voided = 0;
    if (unused.length && series.next_no === b.to_no + 1) {                                  // trailing unused numbers go back to the series
      let end = b.to_no; while (end >= b.from_no && !b.used.includes(end)) end--;
      returned = b.to_no - end;
      if (returned) await tx.query("update bill_series set next_no=$3 where counter_id=$1 and fy=$2", [b.counter_id, b.fy, end + 1]);
      for (const n of unused.filter((n) => n <= end)) { await tx.query("insert into bill_void_numbers(tenant_id,counter_id,fy,no,reason) values($1,$2,$3,$4,'unused in reserved block') on conflict do nothing", [s.tenantId, b.counter_id, b.fy, n]); voided++; }
    } else for (const n of unused) { await tx.query("insert into bill_void_numbers(tenant_id,counter_id,fy,no,reason) values($1,$2,$3,$4,'unused in reserved block') on conflict do nothing", [s.tenantId, b.counter_id, b.fy, n]); voided++; }
    await tx.query("update bill_blocks set status='settled' where id=$1", [blockId]);
    return { returned, voided };
  });
}
export { loadBranch, bad, AppError };
