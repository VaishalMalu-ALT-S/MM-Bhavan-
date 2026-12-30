// Walk-in waiting list: first come first served, with honest wait estimates and held tables (BR-FLR-*).
import type { Db } from "../db.ts";
import { audit, require as perm, assertBranch, type Session } from "../core.ts";
import { publish } from "../bus.ts";
import { q1, need, conflict, notFound } from "./common.ts";
import { durationFor } from "../../lib/seating.ts";
import * as msg from "./notify.ts";
import { load, options, earliest, guestCheck, sweep, type Option } from "./seating.ts";

const tell = (s: Session, branchId: string) => publish({ tenantId: s.tenantId, branchId, type: "table", data: {} });
const MAX_QUEUE = 60;
const istDate = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

/** Walks the queue in order. Each guest claims the best free table, and later guests plan around that claim. */
async function plan(db: Db, branchId: string) {
  const { tables, res, rules } = await load(db, branchId), now = Date.now();
  const waiting: any[] = await db.query("select * from waitlist where branch_id=$1 and status in ('waiting','notified') order by joined_at, no", [branchId]);
  const virtual: any[] = [], out: any[] = [];
  let pos = 0;
  for (const w of waiting) {
    if (w.status === "notified") { out.push({ ...w, pos: ++pos, readyNow: true, held: true, option: null, etaAt: null }); continue; }
    const dur = durationFor(rules, w.guests), all = [...res, ...virtual];
    const o = options(tables, all, rules, w.guests, now, dur, now);
    if (o.length) {
      const pick = o[0];
      virtual.push({ id: "v" + w.id, at: new Date(now).toISOString(), duration_min: dur, table_ids: pick.tableIds, guests: w.guests, status: "held" });
      out.push({ ...w, pos: ++pos, readyNow: true, held: false, option: pick, etaAt: now });
    } else {
      const e = earliest(tables, all, rules, w.guests, now, dur, now);
      if (e) virtual.push({ id: "v" + w.id, at: new Date(e.at).toISOString(), duration_min: dur, table_ids: e.option.tableIds, guests: w.guests, status: "held" });
      out.push({ ...w, pos: ++pos, readyNow: false, held: false, option: e?.option ?? null, etaAt: e?.at ?? null });
    }
  }
  return { out, rules, now };
}
const view = (x: any, now: number, rules: any) => ({
  id: x.id, no: x.no, name: x.name, phone: x.phone, guests: x.guests, note: x.note, status: x.status, pos: x.pos,
  joined_at: x.joined_at, waited_min: Math.max(0, Math.round((now - new Date(x.joined_at).getTime()) / 60000)), quote_min: x.quote_min,
  ready: x.readyNow, wait_min: x.etaAt != null ? Math.max(0, Math.round((x.etaAt - now) / 60000)) : null,
  table_text: (x.option as Option | null)?.text ?? null, table_ids: x.status === "notified" ? x.table_ids : x.option?.tableIds ?? null,
  hold_until: x.status === "notified" ? new Date(new Date(x.notified_at).getTime() + rules.grace_min * 60000).toISOString() : null,
});

export async function list(db: Db, s: Session, branchId: string) {
  perm(s, "floor", "V", branchId); assertBranch(s, branchId);
  try { perm(s, "floor", "E", branchId); await sweep(db, s, branchId); } catch { /* viewers see the queue without changing it */ }
  const { out, rules, now } = await plan(db, branchId);
  const names = new Map((await db.query("select id, name from dining_tables where branch_id=$1", [branchId])).map((t: any) => [t.id, t.name]));
  const rows = out.map((x) => { const v: any = view(x, now, rules); if (x.status === "notified") v.table_text = (x.table_ids ?? []).map((i: string) => names.get(i)).filter(Boolean).join(" + "); return v; });
  const today = await db.query("select status, extract(epoch from (coalesce(seated_at, ended_at) - joined_at))/60 m from waitlist where branch_id=$1 and business_date=$2", [branchId, istDate()]);
  const seated = today.filter((r: any) => r.status === "seated"), avg = seated.length ? Math.round(seated.reduce((a: number, r: any) => a + Number(r.m), 0) / seated.length) : null;
  return { entries: rows, stats: { waiting: rows.length, seatedToday: seated.length, leftToday: today.filter((r: any) => ["left", "no_show"].includes(r.status)).length, avgWaitMin: avg }, holdMin: rules.grace_min };
}

export async function join(db: Db, s: Session, a: { branchId: string; name: string; phone?: string; guests: number; note?: string }) {
  perm(s, "floor", "E", a.branchId); assertBranch(s, a.branchId);
  const name = String(a.name ?? "").trim(); need(name && name.length <= 60, "Enter the guest name", "name");
  need(!a.phone || /^[6-9]\d{9}$/.test(a.phone), "Enter a 10 digit mobile number", "phone");
  const done = await db.tx(async (tx) => {
    const { tables, rules } = await load(tx, a.branchId); guestCheck(a.guests, tables, rules);
    await tx.query("select 1 from branches where id=$1 for update", [a.branchId]);   // one token at a time
    const active = await tx.query("select id, phone from waitlist where branch_id=$1 and status in ('waiting','notified')", [a.branchId]);
    need(active.length < MAX_QUEUE, "The waiting list is full. Please ask guests to try later.", "queue_full");
    if (a.phone) need(!active.some((x: any) => x.phone === a.phone), "This number is already on the waiting list", "duplicate");
    const date = istDate(), no = (await q1(tx, "select coalesce(max(no),0)+1 n from waitlist where branch_id=$1 and business_date=$2", [a.branchId, date])).n;
    const dur = durationFor(rules, a.guests), now = Date.now();
    const before = await plan(tx, a.branchId);
    const w = (await tx.query("insert into waitlist(tenant_id,branch_id,no,business_date,name,phone,guests,note,by_user) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *", [s.tenantId, a.branchId, no, date, name, a.phone ?? null, a.guests, a.note?.trim() || null, s.userId]))[0];
    const after = await plan(tx, a.branchId), me = after.out.find((x) => x.id === w.id);
    const quote = me?.etaAt != null ? Math.max(0, Math.round((me.etaAt - now) / 60000)) : null;
    if (quote != null) await tx.query("update waitlist set quote_min=$2 where id=$1", [w.id, quote]);
    await audit(tx, s, { action: "waitlist_join", branchId: a.branchId, entity: "waitlist", entityId: w.id, next: { no, guests: a.guests, ahead: before.out.length } });
    tell(s, a.branchId);
    return { ...view({ ...w, ...me }, now, rules), tableFreeNow: !!me?.readyNow };
  });
  await msg.send(db, { tenantId: s.tenantId, branchId: a.branchId, phone: a.phone, template: "wait_joined", vars: { name, no: done.no, guests: a.guests, wait: done.ready ? 0 : done.wait_min }, ref: done.id });
  return done;
}

/** Tell the guest their table is ready. The table is held for them until the hold time passes. */
export async function notify(db: Db, s: Session, id: string) {
  const w = await q1(db, "select * from waitlist where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!w) throw notFound("Guest not found");
  perm(s, "floor", "E", w.branch_id);
  const done = await db.tx(async (tx) => {
    const cur = await q1(tx, "select * from waitlist where id=$1 for update", [id]);
    need(cur.status === "waiting", cur.status === "notified" ? "This guest has already been called" : `This guest is ${cur.status.replace("_", " ")}`, "bad_wait");
    const { out, rules, now } = await plan(tx, cur.branch_id), me = out.find((x) => x.id === id)!;
    if (!me.readyNow || !me.option) {
      const ahead = out.find((x) => x.pos < me.pos && x.status === "waiting" && x.readyNow);
      throw conflict(me.etaAt ? `No table is free for ${cur.guests} yet. The earliest is in about ${Math.max(1, Math.round((me.etaAt - now) / 60000))} minutes.` : `No table can take ${cur.guests} soon.`, ahead ? "queue_order" : "none_free");
    }
    await tx.query("update waitlist set status='notified', notified_at=now(), table_ids=$2::jsonb where id=$1", [id, JSON.stringify(me.option.tableIds)]);
    await audit(tx, s, { action: "waitlist_notify", branchId: cur.branch_id, entity: "waitlist", entityId: id, next: { tables: me.option.names } });
    tell(s, cur.branch_id);
    return { id, tables: me.option.names, holdMin: rules.grace_min, text: me.option.text, guest: { name: cur.name, no: cur.no, phone: cur.phone } };
  });
  await msg.send(db, { tenantId: s.tenantId, branchId: w.branch_id, phone: done.guest.phone, template: "wait_called", vars: { name: done.guest.name, no: done.guest.no, hold: done.holdMin }, ref: id });
  const { guest, ...out } = done; return out;
}

export async function leave(db: Db, s: Session, id: string, reason: "left" | "no_show" = "left") {
  const w = await q1(db, "select * from waitlist where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!w) throw notFound("Guest not found");
  perm(s, "floor", "E", w.branch_id);
  need(["waiting", "notified"].includes(w.status), `This guest is already ${w.status.replace("_", " ")}`, "bad_wait");
  await db.query("update waitlist set status=$2, ended_at=now(), table_ids=null where id=$1", [id, reason === "no_show" ? "no_show" : "left"]);
  await audit(db, s, { action: "waitlist_leave", branchId: w.branch_id, entity: "waitlist", entityId: id, reason });
  tell(s, w.branch_id); return { ok: true };
}
