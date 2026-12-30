// Customers (Module 7) and Collections (Module 5).
import type { Db } from "../db.ts";
import { audit, require as perm, requireApproval, scopeBranches, assertBranch, type Session } from "../core.ts";
import { q1, r2, need, bad, conflict, notFound, raise } from "./common.ts";
import { businessDate } from "../../lib/billing.ts";
import { publish } from "../bus.ts";

// ---------------------------------------------------------------- customers
export async function lookupCustomer(db: Db, s: Session, phone: string) {
  perm(s, "customers", "V");
  need(/^[6-9]\d{9}$/.test(phone), "Enter a 10 digit mobile number", "bad_phone");
  const c = await q1(db, "select id, name, phone, points, tags, diet, visits, total_spend, consent_marketing from customers where tenant_id=$1 and phone=$2 and erased_at is null", [s.tenantId, phone]);   // AC-CUS-01
  return c ?? null;
}
export async function saveCustomer(db: Db, s: Session, a: { id?: string; phone: string; name?: string; email?: string; birthday?: string; anniversary?: string; diet?: string; tags?: string[]; consent?: boolean; addresses?: { label?: string; line: string; zone?: string }[] }) {
  return db.tx(async (tx) => {
    perm(s, "customers", "E");
    need(/^[6-9]\d{9}$/.test(a.phone), "Enter a 10 digit mobile number", "bad_phone");
    if (a.email) need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email), "Enter a valid email", "bad_email");
    const dup = await q1(tx, "select id from customers where tenant_id=$1 and phone=$2 and id is distinct from $3", [s.tenantId, a.phone, a.id ?? null]);     // BR-CUS-01
    if (dup) throw conflict("A customer with this phone number already exists", "duplicate_phone");
    let id = a.id;
    const consentChanged = a.consent !== undefined;
    if (id) {
      const old = await q1(tx, "select * from customers where id=$1 and tenant_id=$2", [id, s.tenantId]);
      if (!old) throw notFound("Customer not found");
      await tx.query("update customers set phone=$2,name=$3,email=$4,birthday=$5,anniversary=$6,diet=coalesce($7,diet),tags=coalesce($8::text[],tags) where id=$1", [id, a.phone, a.name ?? null, a.email ?? null, a.birthday ?? null, a.anniversary ?? null, a.diet ?? null, a.tags ?? null]);
    } else id = (await tx.query("insert into customers(tenant_id,phone,name,email,birthday,anniversary,diet,tags) values($1,$2,$3,$4,$5,$6,coalesce($7,'veg'),coalesce($8::text[],'{}')) returning id", [s.tenantId, a.phone, a.name ?? null, a.email ?? null, a.birthday ?? null, a.anniversary ?? null, a.diet ?? null, a.tags ?? null]))[0].id;
    if (consentChanged) {                                                           // BR-CUS-02 opt-in and opt-out take effect at once
      if (a.consent) await tx.query("update customers set consent_marketing=true, consent_at=now(), opted_out_at=null where id=$1", [id]);
      else await tx.query("update customers set consent_marketing=false, opted_out_at=now() where id=$1", [id]);
      await audit(tx, s, { action: a.consent ? "consent_given" : "consent_withdrawn", entity: "customer", entityId: id });
    }
    for (const ad of a.addresses ?? []) { need(ad.line?.trim(), "Address cannot be empty"); await tx.query("insert into customer_addresses(tenant_id,customer_id,label,line,zone) values($1,$2,$3,$4,$5)", [s.tenantId, id, ad.label ?? null, ad.line.trim(), ad.zone ?? null]); }
    return q1(tx, "select * from customers where id=$1", [id]);
  });
}
export async function listCustomers(db: Db, s: Session, f: { q?: string; tag?: string; limit?: number } = {}) {
  perm(s, "customers", "V");
  return db.query("select id,phone,name,points,visits,total_spend,tags,diet,consent_marketing,created_at from customers where tenant_id=$1 and erased_at is null and ($2::text is null or phone like $2||'%' or lower(name) like '%'||lower($2)||'%') and ($3::text is null or $3 = any(tags)) order by total_spend desc limit $4", [s.tenantId, f.q || null, f.tag || null, Math.min(f.limit ?? 100, 500)]);
}
export async function customerProfile(db: Db, s: Session, id: string) {
  perm(s, "customers", "V");
  const c = await q1(db, "select * from customers where id=$1 and tenant_id=$2 and erased_at is null", [id, s.tenantId]);
  if (!c) throw notFound("Customer not found");
  const scope = s.branchIds;
  return {
    customer: c,
    addresses: await db.query("select * from customer_addresses where customer_id=$1", [id]),
    visits: await db.query("select id, bill_no, total, channel, paid_at from orders where customer_id=$1 and status in ('paid','refunded') and branch_id = any($2::uuid[]) order by paid_at desc limit 20", [id, scope]),
    favourites: await db.query("select oi.name, sum(oi.qty)::float qty from order_items oi join orders o on o.id=oi.order_id where o.customer_id=$1 and not oi.cancelled group by oi.name order by qty desc limit 5", [id]),
    ledger: await db.query("select delta, kind, at from points_ledger where customer_id=$1 order by at desc limit 20", [id]),
  };
}
/** Marketing list: only opted-in, never opted-out or erased customers (AC-CUS-02). */
export async function marketingList(db: Db, s: Session, f: { tag?: string; birthdayMonth?: number } = {}) {
  perm(s, "customers", "V");
  return db.query("select id, name, phone from customers where tenant_id=$1 and consent_marketing and opted_out_at is null and erased_at is null and ($2::text is null or $2 = any(tags)) and ($3::int is null or extract(month from birthday) = $3)", [s.tenantId, f.tag ?? null, f.birthdayMonth ?? null]);
}
export async function submitFeedback(db: Db, s: Session, a: { orderId: string; rating: number; comment?: string }) {
  return db.tx(async (tx) => {
    need(Number.isInteger(a.rating) && a.rating >= 1 && a.rating <= 5, "Rating is 1 to 5", "bad_rating");
    const o = await q1(tx, "select * from orders where id=$1 and tenant_id=$2", [a.orderId, s.tenantId]);
    if (!o) throw notFound("Order not found");
    assertBranch(s, o.branch_id);
    need(!(await q1(tx, "select 1 from feedback where order_id=$1", [a.orderId])), "Feedback already recorded for this bill", "duplicate");
    await tx.query("insert into feedback(tenant_id,branch_id,order_id,customer_id,rating,comment) values($1,$2,$3,$4,$5,$6)", [s.tenantId, o.branch_id, o.id, o.customer_id, a.rating, a.comment?.slice(0, 500) ?? null]);
    if (a.rating <= 2) await raise(tx, s.tenantId, o.branch_id, "low_rating", `Rating ${a.rating} on bill ${o.bill_no ?? ""}${a.comment ? ": " + a.comment.slice(0, 80) : ""}`, `fb-${o.id}`, "high");   // AC-CUS-03
    return { ok: true };
  });
}
/** DPDP Act 2023: erase on request. Personal fields are removed; bills keep totals for the 8 year record rule. */
export async function eraseCustomer(db: Db, s: Session, id: string, reason: string) {
  return db.tx(async (tx) => {
    perm(s, "customers", "F");
    const c = await q1(tx, "select * from customers where id=$1 and tenant_id=$2", [id, s.tenantId]);
    if (!c) throw notFound("Customer not found");
    await tx.query("update customers set name='Erased customer', email=null, birthday=null, anniversary=null, phone='X'||substr(id::text,1,9), consent_marketing=false, opted_out_at=now(), erased_at=now(), tags='{}' where id=$1", [id]);
    await tx.query("delete from customer_addresses where customer_id=$1", [id]);
    await tx.query("insert into dpdp_requests(tenant_id,customer_id,kind,by_user) values($1,$2,'erase',$3)", [s.tenantId, id, s.userId]);
    await audit(tx, s, { action: "customer_erased", entity: "customer", entityId: id, reason });
    return { ok: true };
  });
}
export async function exportCustomerData(db: Db, s: Session, id: string) {
  const p = await customerProfile(db, s, id);
  await db.query("insert into dpdp_requests(tenant_id,customer_id,kind,by_user) values($1,$2,'export',$3)", [s.tenantId, id, s.userId]);
  return p;
}
export async function customerReports(db: Db, s: Session, branchId?: string) {
  perm(s, "customers", "V");
  const b = scopeBranches(s, branchId);
  return {
    newVsRepeat: (await q1(db, "select count(*) filter (where visits<=1)::int fresh, count(*) filter (where visits>1)::int repeat from customers where tenant_id=$1 and erased_at is null", [s.tenantId])),
    top: await db.query("select name, phone, total_spend, visits from customers where tenant_id=$1 and erased_at is null order by total_spend desc limit 10", [s.tenantId]),
    pointsOutstanding: (await q1(db, "select coalesce(sum(points),0)::int v from customers where tenant_id=$1", [s.tenantId])).v,
    feedback: await db.query("select b.name branch, round(avg(f.rating)::numeric,2)::float score, count(*)::int n from feedback f join branches b on b.id=f.branch_id where f.branch_id = any($1::uuid[]) group by b.name", [b]),
  };
}

// ---------------------------------------------------------------- collections
export async function paymentRegister(db: Db, s: Session, f: { branchId?: string; from?: string; to?: string }) {
  perm(s, "collections", "V");
  const b = scopeBranches(s, f.branchId);
  const from = f.from ?? businessDate(new Date()), to = f.to ?? from;
  const byMode = await db.query("select mode, status, coalesce(sum(amount),0)::float amount, count(*)::int n from payments where branch_id = any($1::uuid[]) and at::date between $2 and $3 group by mode, status order by mode", [b, from, to]);
  const rows = await db.query("select p.id, p.at, p.mode, p.amount, p.status, p.utr, o.bill_no, o.id order_id from payments p left join orders o on o.id=p.order_id where p.branch_id = any($1::uuid[]) and p.at::date between $2 and $3 order by p.at desc limit 300", [b, from, to]);
  const pendingUpi = await db.query("select p.id, p.amount, p.at, o.bill_no from payments p join orders o on o.id=p.order_id where p.branch_id = any($1::uuid[]) and p.mode='upi' and p.status='pending' order by p.at", [b]);
  return { byMode, rows, pendingUpi };
}
/** Import the provider settlement file and match it to the day's UPI bills by UTR (AC-COL-01). */
export async function importSettlement(db: Db, s: Session, a: { branchId: string; provider: string; date: string; ref?: string; fee?: number; lines: { utr: string; amount: number }[] }) {
  return db.tx(async (tx) => {
    perm(s, "collections", "E", a.branchId);
    need(a.lines?.length, "The settlement file has no lines", "empty");
    const gross = r2(a.lines.reduce((t, l) => t + l.amount, 0));
    const st = (await tx.query("insert into settlements(tenant_id,branch_id,provider,settle_date,ref,gross,fee,net) values($1,$2,$3,$4,$5,$6,$7,$8) returning *", [s.tenantId, a.branchId, a.provider, a.date, a.ref ?? null, gross, a.fee ?? 0, r2(gross - (a.fee ?? 0))]))[0];
    const matched: any[] = [], unmatched: any[] = [], mismatched: any[] = [];
    for (const l of a.lines) {
      const p = await q1(tx, "select p.*, o.bill_no from payments p left join orders o on o.id=p.order_id where p.tenant_id=$1 and p.branch_id=$2 and p.mode='upi' and p.utr=$3", [s.tenantId, a.branchId, l.utr]);
      if (!p) { unmatched.push({ utr: l.utr, amount: l.amount, reason: "No bill with this UTR" }); await tx.query("insert into settlement_lines(settlement_id,utr,amount) values($1,$2,$3)", [st.id, l.utr, l.amount]); continue; }
      await tx.query("insert into settlement_lines(settlement_id,utr,order_id,amount) values($1,$2,$3,$4)", [st.id, l.utr, p.order_id, l.amount]);
      if (Math.abs(p.amount - l.amount) > 0.009) mismatched.push({ utr: l.utr, bill: p.bill_no, billed: p.amount, settled: l.amount });
      else { matched.push({ utr: l.utr, bill: p.bill_no, amount: l.amount }); await tx.query("update payments set settlement_id=$2 where id=$1", [p.id, st.id]); }
    }
    const missing = await tx.query("select p.utr, p.amount, o.bill_no from payments p join orders o on o.id=p.order_id where p.branch_id=$1 and p.mode='upi' and p.status='confirmed' and p.at::date=$2 and p.settlement_id is null and (p.utr is null or p.utr <> all($3::text[]))", [a.branchId, a.date, a.lines.map((l) => l.utr)]);
    const diff = r2(unmatched.reduce((t, x) => t + x.amount, 0) + mismatched.reduce((t, x) => t + (x.settled - x.billed), 0) - missing.reduce((t, x) => t + x.amount, 0));
    await tx.query("update settlements set matched=$2, difference=$3 where id=$1", [st.id, !unmatched.length && !mismatched.length && !missing.length, diff]);
    await audit(tx, s, { action: "settlement_import", branchId: a.branchId, entity: "settlement", entityId: st.id });
    return { settlementId: st.id, matched, unmatched, mismatched, billedNotSettled: missing, difference: diff };
  });
}
export async function takeAdvance(db: Db, s: Session, a: { orderId: string; mode: "cash" | "upi" | "card"; amount: number; utr?: string; providerRef?: string }) {
  return db.tx(async (tx) => {
    const o = await q1(tx, "select * from orders where id=$1 and tenant_id=$2 for update", [a.orderId, s.tenantId]);
    if (!o) throw notFound("Order not found");
    perm(s, "collections", "E", o.branch_id);
    need(o.is_advance, "This is not an advance order", "not_advance");
    need(a.amount > 0 && a.amount <= o.total, "Advance must be above zero and within the bill", "bad_advance");
    need(a.mode !== "cash" || o.shift_id, "Cash needs an open shift", "no_open_shift");
    const open = o.shift_id ? await q1(tx, "select status from shifts where id=$1", [o.shift_id]) : null;
    need(a.mode !== "cash" || open?.status === "open", "Cash needs an open shift", "no_open_shift");
    await tx.query("insert into payments(tenant_id,branch_id,order_id,shift_id,advance,mode,amount,status,utr,provider_ref) values($1,$2,$3,$4,true,$5,$6,'confirmed',$7,$8)", [s.tenantId, o.branch_id, o.id, o.shift_id, a.mode, a.amount, a.utr ?? null, a.providerRef ?? null]);
    await tx.query("update orders set advance_paid = advance_paid + $2 where id=$1", [o.id, a.amount]);
    await audit(tx, s, { action: "advance_received", branchId: o.branch_id, entity: "order", entityId: o.id, next: { amount: a.amount, mode: a.mode } });
    return { advancePaid: o.advance_paid + a.amount, balance: r2(o.total - o.advance_paid - a.amount) };
  });
}
export async function creditAccounts(db: Db, s: Session) {
  perm(s, "collections", "V");
  const rows = await db.query(`select a.*, c.phone,
     coalesce((select sum(p.amount) from payments p where p.credit_account_id=a.id and p.mode='credit' and p.status='confirmed'),0)::float billed,
     coalesce((select sum(r.amount) from credit_receipts r where r.credit_account_id=a.id),0)::float received from credit_accounts a left join customers c on c.id=a.customer_id where a.tenant_id=$1 order by a.name`, [s.tenantId]);
  return rows.map((r) => ({ ...r, outstanding: r2(r.billed - r.received) }));
}
export async function saveCreditAccount(db: Db, s: Session, a: { id?: string; customerId?: string; branchId?: string; name: string; limit: number; termsDays?: number; approvalPin?: string }) {
  return db.tx(async (tx) => {
    perm(s, "collections", "A");
    need(a.name?.trim() && a.limit >= 0, "Enter a name and a limit");
    const branch = a.branchId ?? s.branchIds[0];
    assertBranch(s, branch);
    const approver = await requireApproval(tx, s, branch, { kind: "refund", amount: 0 }, a.approvalPin, "Credit account approval");    // BR-COL-01 manager approves a customer for credit
    if (a.id) await tx.query("update credit_accounts set name=$2, credit_limit=$3, terms_days=coalesce($4,terms_days), approved_by=$5 where id=$1 and tenant_id=$6", [a.id, a.name, a.limit, a.termsDays ?? null, approver, s.tenantId]);
    else a.id = (await tx.query("insert into credit_accounts(tenant_id,customer_id,name,credit_limit,terms_days,approved_by) values($1,$2,$3,$4,$5,$6) returning id", [s.tenantId, a.customerId ?? null, a.name, a.limit, a.termsDays ?? 30, approver]))[0].id;
    await audit(tx, s, { action: "credit_account_save", entity: "credit_account", entityId: a.id, approverId: approver, next: { limit: a.limit } });
    return { id: a.id };
  });
}
/** Open credit bills with age buckets 0-30, 31-60, over 60 (AC-COL-03). Receipts are applied oldest first unless allocated. */
export async function ageing(db: Db, s: Session, accountId: string) {
  perm(s, "collections", "V");
  const acc = await q1(db, "select * from credit_accounts where id=$1 and tenant_id=$2", [accountId, s.tenantId]);
  if (!acc) throw notFound("Credit account not found");
  const bills = await db.query("select o.id, o.bill_no, p.amount::float amount, o.paid_at, o.created_at, (current_date - o.business_date) age from payments p join orders o on o.id=p.order_id where p.credit_account_id=$1 and p.mode='credit' and p.status='confirmed' order by o.created_at", [accountId]);
  const receipts = await db.query("select * from credit_receipts where credit_account_id=$1 order by at", [accountId]);
  const paid: Record<string, number> = {};
  for (const r of receipts) { let left = r.amount; for (const al of r.allocations ?? []) { paid[al.orderId] = (paid[al.orderId] ?? 0) + al.amount; left -= al.amount; } for (const b of bills) { if (left <= 0.001) break; const due = b.amount - (paid[b.id] ?? 0); const t = Math.min(due, left); if (t > 0) { paid[b.id] = (paid[b.id] ?? 0) + t; left -= t; } } }
  const open: any[] = bills.map((b) => ({ ...b, due: r2(b.amount - (paid[b.id] ?? 0)) })).filter((b) => b.due > 0.009);
  const bucket = (lo: number, hi: number) => r2(open.filter((b) => b.age >= lo && b.age <= hi).reduce((t, b) => t + b.due, 0));
  return { account: acc, open, buckets: { "0-30": bucket(0, 30), "31-60": bucket(31, 60), "over60": bucket(61, 99999) }, total: r2(open.reduce((t, b) => t + b.due, 0)) };
}
export async function receiveCredit(db: Db, s: Session, a: { accountId: string; amount: number; mode: string; utr?: string; allocations?: { orderId: string; amount: number }[] }) {
  return db.tx(async (tx) => {
    perm(s, "collections", "E");
    need(a.amount > 0, "Enter an amount above zero");
    const acc = await q1(tx, "select * from credit_accounts where id=$1 and tenant_id=$2", [a.accountId, s.tenantId]);
    if (!acc) throw notFound("Credit account not found");
    const x = await ageing(tx, s, a.accountId);
    need(a.amount <= x.total + 0.001, `Only ₹${x.total} is outstanding`, "overpay");
    const al = a.allocations ?? [];
    need(al.reduce((t, x) => t + x.amount, 0) <= a.amount + 0.001, "Allocated more than received", "bad_allocation");
    await tx.query("insert into credit_receipts(tenant_id,credit_account_id,amount,mode,utr,allocations,by_user) values($1,$2,$3,$4,$5,$6,$7)", [s.tenantId, a.accountId, a.amount, a.mode, a.utr ?? null, JSON.stringify(al), s.userId]);
    await audit(tx, s, { action: "credit_receipt", entity: "credit_account", entityId: a.accountId, next: { amount: a.amount } });
    return ageing(tx, s, a.accountId);
  });
}
export async function refundRegister(db: Db, s: Session, branchId?: string) {
  perm(s, "collections", "V");
  return db.query("select r.at, r.amount, r.mode, r.reason, o.bill_no, u.name approver from refunds r join orders o on o.id=r.order_id left join users u on u.id=r.approved_by where r.branch_id = any($1::uuid[]) order by r.at desc limit 200", [scopeBranches(s, branchId)]);
}
export async function recordDeposit(db: Db, s: Session, a: { branchId: string; amount: number; bankRef?: string; shiftId?: string; date?: string }) {
  perm(s, "collections", "E", a.branchId);
  need(a.amount > 0, "Enter an amount above zero");
  await db.query("insert into bank_deposits(tenant_id,branch_id,shift_id,business_date,amount,bank_ref,by_user) values($1,$2,$3,$4,$5,$6,$7)", [s.tenantId, a.branchId, a.shiftId ?? null, a.date ?? businessDate(new Date()), a.amount, a.bankRef ?? null, s.userId]);
  return { ok: true };
}
export { publish, bad };
