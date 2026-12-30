// Cashier shift: float, drops, X and Z reports, close with cash difference, day end. Module 8.
import type { Db } from "../db.ts";
import { audit, require as perm, requireApproval, type Session } from "../core.ts";
import { businessDate } from "../../lib/billing.ts";
import { publish } from "../bus.ts";
import { q1, r2, raise, loadTenant, loadBranch, need, conflict, notFound, bad } from "./common.ts";

export const DENOMS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;
export function countTotal(counts: Record<string, number>) {
  let t = 0;
  for (const [k, v] of Object.entries(counts ?? {})) {
    const d = Number(k);
    if (!DENOMS.includes(d as any)) throw bad(`₹${k} is not a note or coin denomination`, "bad_denomination");
    if (!Number.isInteger(v) || v < 0 || v > 100000) throw bad("Counts must be whole numbers", "bad_count");
    t += d * v;
  }
  return t;
}

export async function openShift(db: Db, s: Session, a: { counterId: string; floatCounts: Record<string, number> }) {
  return db.tx(async (tx) => {
    const counter = await q1(tx, "select * from counters where id=$1 and tenant_id=$2", [a.counterId, s.tenantId]);
    if (!counter) throw notFound("Counter not found");
    perm(s, "shift", "E", counter.branch_id);
    const branch = await loadBranch(tx, s, counter.branch_id);
    need(branch.status === "live", "This branch is not live", "branch_not_live");
    const today = businessDate(new Date());
    need(!(await q1(tx, "select 1 from day_end where branch_id=$1 and business_date=$2", [branch.id, today])), "The day is already closed for this branch", "day_closed");
    const mine = await q1(tx, "select s.id, c.name from shifts s join counters c on c.id=s.counter_id where s.cashier_id=$1 and s.status='open'", [s.userId]);
    if (mine) throw conflict(`You already have an open shift on ${mine.name}. Close it or hand over first.`, "shift_open");
    if (await q1(tx, "select 1 from shifts where counter_id=$1 and status='open'", [a.counterId])) throw conflict("This counter already has an open shift", "counter_busy");   // one cashier per counter
    const float = countTotal(a.floatCounts);
    const no = (await q1(tx, "select coalesce(max(no),0)+1 n from shifts where branch_id=$1", [branch.id])).n;
    const sh = (await tx.query("insert into shifts(tenant_id,branch_id,counter_id,no,cashier_id,business_date,float_counts,float_total) values($1,$2,$3,$4,$5,$6,$7,$8) returning *", [s.tenantId, branch.id, a.counterId, no, s.userId, today, JSON.stringify(a.floatCounts), float]))[0];
    await audit(tx, s, { action: "shift_open", branchId: branch.id, entity: "shift", entityId: sh.id, next: { no, float } });
    publish({ tenantId: s.tenantId, branchId: branch.id, type: "shift", data: { id: sh.id } });
    return sh;
  });
}

export async function cashMove(db: Db, s: Session, shiftId: string, a: { kind: "cash_in" | "cash_out" | "drop"; amount: number; reason: string }) {
  return db.tx(async (tx) => {
    const sh = await q1(tx, "select * from shifts where id=$1 and tenant_id=$2 for update", [shiftId, s.tenantId]);
    if (!sh) throw notFound("Shift not found");
    perm(s, "shift", "E", sh.branch_id);
    need(sh.status === "open", "This shift is closed", "shift_closed");
    need(a.amount > 0 && a.amount < 10000000, "Enter an amount above zero");
    need(a.reason?.trim().length >= 2, "Give a reason", "reason_required");
    if (a.kind !== "cash_in") {
      const x = await expected(tx, shiftId);
      need(a.amount <= x.expected + 0.001, `The drawer holds only ₹${x.expected}`, "not_enough_cash");
    }
    await tx.query("insert into cash_movements(tenant_id,shift_id,kind,amount,reason,by_user) values($1,$2,$3,$4,$5,$6)", [s.tenantId, shiftId, a.kind, a.amount, a.reason.trim(), s.userId]);
    await audit(tx, s, { action: `shift_${a.kind}`, branchId: sh.branch_id, entity: "shift", entityId: shiftId, reason: a.reason, next: { amount: a.amount } });
    return expected(tx, shiftId);
  });
}

/** Expected cash = opening float + cash sales + cash in - cash out - drops - cash refunds (AC-SHF-01). Rider settlements count as cash in. */
export async function expected(db: Db, shiftId: string) {
  const sh = await q1(db, "select float_total from shifts where id=$1", [shiftId]);
  const sales = (await q1(db, "select coalesce(sum(p.amount),0) v from payments p where p.shift_id=$1 and p.mode='cash' and p.status='confirmed'", [shiftId])).v;
  const mv = await db.query("select kind, coalesce(sum(amount),0) v from cash_movements where shift_id=$1 group by kind", [shiftId]);
  const m = (k: string) => mv.find((x) => x.kind === k)?.v ?? 0;
  const refunds = m("refund");
  const exp = r2(sh.float_total + sales + m("cash_in") + m("rider_settle") - m("cash_out") - m("drop") - refunds);
  return { float: sh.float_total, cashSales: sales, cashIn: m("cash_in"), riderSettle: m("rider_settle"), cashOut: m("cash_out"), drops: m("drop"), cashRefunds: refunds, expected: exp };
}

/** The same query serves X, Z and the bill register so totals always agree (AC-SHF-03). */
export async function shiftBills(db: Db, shiftId: string) {
  return db.query("select id, bill_no, channel, status, total, discount, cgst, sgst, service_charge, packing, round_off from orders where shift_id=$1 and status in ('paid','refunded') order by bill_seq nulls last, created_at", [shiftId]);
}

export async function report(db: Db, s: Session, shiftId: string, kind: "X" | "Z" = "X") {
  const sh = await q1(db, "select sh.*, c.name counter_name, u.name cashier_name from shifts sh join counters c on c.id=sh.counter_id join users u on u.id=sh.cashier_id where sh.id=$1 and sh.tenant_id=$2", [shiftId, s.tenantId]);
  if (!sh) throw notFound("Shift not found");
  perm(s, "shift", "V", sh.branch_id);
  if (kind === "Z" && sh.status === "closed" && sh.z_report) return sh.z_report;        // locked figures (BR-SHF-04)
  const bills = await shiftBills(db, shiftId);
  const byMode = await db.query("select mode, coalesce(sum(amount),0) amount, count(*)::int n from payments where shift_id=$1 and status='confirmed' group by mode order by mode", [shiftId]);
  const pending = (await q1(db, "select coalesce(sum(amount),0) v from payments where shift_id=$1 and status='pending'", [shiftId])).v;
  const refunds = (await q1(db, "select coalesce(sum(r.amount),0) v from refunds r join orders o on o.id=r.order_id where o.shift_id=$1", [shiftId])).v;
  const voids = await q1(db, "select count(*)::int n, coalesce(sum(total),0) v from orders where shift_id=$1 and status='cancelled' and bill_no is not null", [shiftId]);
  const x = await expected(db, shiftId);
  const gross = r2(bills.reduce((t, b) => t + b.total, 0));
  return {
    kind, shiftNo: sh.no, counter: sh.counter_name, cashier: sh.cashier_name, openedAt: sh.opened_at, closedAt: sh.closed_at, status: sh.status,
    bills: bills.length, billTotal: gross, discount: r2(bills.reduce((t, b) => t + b.discount, 0)), cgst: r2(bills.reduce((t, b) => t + b.cgst, 0)), sgst: r2(bills.reduce((t, b) => t + b.sgst, 0)),
    byMode, pendingUpi: pending, refunds, voids, cash: x, firstBill: bills[0]?.bill_no ?? null, lastBill: bills.at(-1)?.bill_no ?? null,
    counted: sh.counted_total, diff: sh.diff, diffReason: sh.diff_reason, register: bills,
  };
}

export async function closeShift(db: Db, s: Session, shiftId: string, a: { counts: Record<string, number>; reason?: string; approvalPin?: string; moveOpenOrdersTo?: string | null }) {
  return db.tx(async (tx) => {
    const sh = await q1(tx, "select * from shifts where id=$1 and tenant_id=$2 for update", [shiftId, s.tenantId]);
    if (!sh) throw notFound("Shift not found");
    perm(s, "shift", "E", sh.branch_id);
    need(sh.status === "open", "This shift is already closed", "shift_closed");
    need(sh.cashier_id === s.userId || s.roles.some((r) => r.canApprove), "Only the shift cashier or a manager can close it", "not_your_shift");
    const open = await tx.query("select id, held from orders where shift_id=$1 and status not in ('paid','cancelled','refunded')", [shiftId]);
    if (open.length) {                                                               // BR-SHF-02
      need(a.moveOpenOrdersTo, `${open.length} open or held order(s) must be paid, cancelled or moved to another shift`, "open_orders");
      const target = await q1(tx, "select id from shifts where id=$1 and branch_id=$2 and status='open' and id<>$3", [a.moveOpenOrdersTo, sh.branch_id, shiftId]);
      need(target, "The shift to move orders to is not open", "bad_target_shift");
      await tx.query("update orders set shift_id=$2, counter_id=(select counter_id from shifts where id=$2) where shift_id=$1 and status not in ('paid','cancelled','refunded')", [shiftId, a.moveOpenOrdersTo]);
      await audit(tx, s, { action: "shift_orders_moved", branchId: sh.branch_id, entity: "shift", entityId: shiftId, next: { to: a.moveOpenOrdersTo, count: open.length } });
    }
    const counted = countTotal(a.counts);
    const x = await expected(tx, shiftId);
    const diff = r2(counted - x.expected);
    const tenant = await loadTenant(tx, s.tenantId);
    let approver: string | null = null;
    if (Math.abs(diff) > tenant.cash_diff_limit) {                                   // BR-SHF-03
      approver = await requireApproval(tx, s, sh.branch_id, { kind: "cash_diff", amount: diff }, a.approvalPin, a.reason);
      await raise(tx, s.tenantId, sh.branch_id, "cash_short", `Shift ${sh.no} cash ${diff < 0 ? "short" : "over"} by ₹${Math.abs(diff)}`, `cash-${shiftId}`);
    } else if (diff !== 0) need(a.reason?.trim(), "Give a reason for the difference", "reason_required");
    await tx.query("update shifts set status='closed', closed_at=now(), counted_counts=$2, counted_total=$3, expected_cash=$4, diff=$5, diff_reason=$6, diff_approver=$7 where id=$1", [shiftId, JSON.stringify(a.counts), counted, x.expected, diff, a.reason ?? null, approver]);
    const z = await report(tx, s, shiftId, "X");
    const zr = { ...z, kind: "Z", status: "closed", closedAt: new Date().toISOString(), counted, diff, diffReason: a.reason ?? null };
    await tx.query("update shifts set z_report=$2 where id=$1", [shiftId, JSON.stringify(zr)]);
    await audit(tx, s, { action: "shift_close", branchId: sh.branch_id, entity: "shift", entityId: shiftId, reason: a.reason, approverId: approver, next: { counted, expected: x.expected, diff } });
    publish({ tenantId: s.tenantId, branchId: sh.branch_id, type: "shift", data: { id: shiftId } });
    return zr;
  });
}

export async function reopenShift(db: Db, s: Session, shiftId: string, a: { reason: string; approvalPin?: string }) {
  return db.tx(async (tx) => {
    const sh = await q1(tx, "select * from shifts where id=$1 and tenant_id=$2 for update", [shiftId, s.tenantId]);
    if (!sh) throw notFound("Shift not found");
    perm(s, "shift", "A", sh.branch_id);
    need(sh.status === "closed", "This shift is not closed", "not_closed");
    need(!(await q1(tx, "select 1 from day_end where branch_id=$1 and business_date=$2", [sh.branch_id, sh.business_date])), "The day is closed. A head office user must reopen it.", "day_closed");
    need(!(await q1(tx, "select 1 from shifts where counter_id=$1 and status='open'", [sh.counter_id])), "Another shift is open on this counter", "counter_busy");
    const approver = await requireApproval(tx, s, sh.branch_id, { kind: "shift_reopen" }, a.approvalPin, a.reason);
    await tx.query("update shifts set status='open', closed_at=null, reopened_by=$2, z_report=null where id=$1", [shiftId, s.userId]);
    await audit(tx, s, { action: "shift_reopen", branchId: sh.branch_id, entity: "shift", entityId: shiftId, reason: a.reason, approverId: approver });   // BR-SHF-04
    return { ok: true };
  });
}

/** Day end once every shift in the branch is closed; queues the owners' summary (AC-MIS-02). */
export async function dayEnd(db: Db, s: Session, branchId: string, date?: string) {
  return db.tx(async (tx) => {
    perm(s, "shift", "A", branchId);
    const branch = await loadBranch(tx, s, branchId);
    const d = date ?? businessDate(new Date());
    need(!(await q1(tx, "select 1 from day_end where branch_id=$1 and business_date=$2", [branchId, d])), "The day is already closed", "day_closed");
    const open = await tx.query("select no from shifts where branch_id=$1 and business_date=$2 and status='open'", [branchId, d]);
    need(!open.length, `Close shift ${open.map((x) => "#" + x.no).join(", ")} first`, "shifts_open");
    const stuck = await q1(tx, "select count(*)::int n from orders where branch_id=$1 and business_date=$2 and status not in ('paid','cancelled','refunded')", [branchId, d]);
    need(stuck.n === 0, `${stuck.n} order(s) are still open`, "open_orders");
    const t = await q1(tx, "select count(*)::int bills, coalesce(sum(total),0) sales from orders where branch_id=$1 and business_date=$2 and status in ('paid','refunded')", [branchId, d]);
    const diff = (await q1(tx, "select coalesce(sum(diff),0) v from shifts where branch_id=$1 and business_date=$2", [branchId, d])).v;
    const summary = { bills: t.bills, sales: r2(t.sales), cashDifference: diff };
    await tx.query("insert into day_end(tenant_id,branch_id,business_date,closed_by,summary) values($1,$2,$3,$4,$5)", [s.tenantId, branchId, d, s.userId, JSON.stringify(summary)]);
    const owners = await tx.query("select u.email from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id where u.tenant_id=$1 and r.key in ('head_office','franchise_owner') and u.email is not null", [s.tenantId]);
    const tpl = await q1(tx, "select body from message_templates where tenant_id=$1 and kind='summary' limit 1", [s.tenantId]);
    const body = (tpl?.body ?? "{{branch}} day end: sales {{sales}}, bills {{bills}}, cash difference {{diff}}").replace("{{branch}}", branch.name).replace("{{sales}}", `₹${summary.sales}`).replace("{{bills}}", String(t.bills)).replace("{{diff}}", `₹${diff}`);
    for (const o of owners) await tx.query("insert into outbox(tenant_id,channel,to_addr,kind,body) values($1,'email',$2,'day_end',$3)", [s.tenantId, o.email, body]);
    await audit(tx, s, { action: "day_end", branchId, entity: "branch", entityId: branchId, next: summary });
    return summary;
  });
}
