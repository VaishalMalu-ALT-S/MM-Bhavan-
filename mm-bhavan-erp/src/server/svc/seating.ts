// Seating, joined tables, booking buffers and automatic table timing (BR-FLR-*).
import type { Db } from "../db.ts";
import { audit, require as perm, assertBranch, type Session } from "../core.ts";
import { publish } from "../bus.ts";
import { q1, need, bad, conflict, notFound } from "./common.ts";
import * as notify from "./notify.ts";
import { DEFAULT_RULES, candidates, capacityOf, clashes, durationFor, largestParty, natural, runs, wording, type Block, type Rules, type Tbl } from "../../lib/seating.ts";

const IST = "+05:30";
const OCCUPIED = ["seated", "ordered", "served", "bill_printed", "paid"];
const RULE_KEYS = Object.keys(DEFAULT_RULES) as (keyof Rules)[];

export async function getRules(db: Db, branchId: string): Promise<Rules & { notify_channel: string }> {
  const r = await q1(db, "select * from floor_rules where branch_id=$1", [branchId]);
  return { ...DEFAULT_RULES, ...(r ? Object.fromEntries(RULE_KEYS.map((k) => [k, r[k]])) : {}), notify_channel: r?.notify_channel ?? "off" } as Rules & { notify_channel: string };
}
export async function setRules(db: Db, s: Session, branchId: string, v: Partial<Rules> & { notify_channel?: string }) {
  perm(s, "floor", "A", branchId); assertBranch(s, branchId);
  const { notify_channel: curChannel, ...cur } = await getRules(db, branchId), next: Rules = { ...cur };
  const channel = v.notify_channel ?? curChannel; need(["off", "sms", "whatsapp"].includes(channel), "Choose off, SMS or WhatsApp", "bad_rule");
  for (const k of RULE_KEYS) if (v[k] !== undefined) { const n = Number(v[k]); need(Number.isInteger(n) && n >= 0 && n <= 1440, `${k.replace(/_/g, " ")} must be a whole number`, "bad_rule"); (next as any)[k] = n; }
  need(next.open_hour < next.close_hour, "Opening hour must be before closing hour", "bad_rule");
  need(next.max_join >= 1 && next.max_join <= 6, "Joining is limited to 1 to 6 tables", "bad_rule");
  const t = await q1(db, "select tenant_id from branches where id=$1 and tenant_id=$2", [branchId, s.tenantId]); if (!t) throw notFound("Branch not found");
  await db.query(`insert into floor_rules(branch_id,tenant_id,notify_channel,${RULE_KEYS.join(",")}) values($1,$2,$3,${RULE_KEYS.map((_, i) => "$" + (i + 4)).join(",")})
    on conflict (branch_id) do update set notify_channel=excluded.notify_channel,${RULE_KEYS.map((k) => `${k}=excluded.${k}`).join(",")}`, [branchId, s.tenantId, channel, ...RULE_KEYS.map((k) => next[k])]);
  await audit(db, s, { action: "floor_rules", branchId, entity: "branch", entityId: branchId, old: { ...cur, notify_channel: curChannel }, next: { ...next, notify_channel: channel } });
  return { ...next, notify_channel: channel };
}

type Row = any;
export async function load(db: Db, branchId: string, lock = false) {
  const tables: Row[] = await db.query(`select t.*, a.name area from dining_tables t join floor_areas a on a.id=t.area_id where t.branch_id=$1 order by a.sort, t.name ${lock ? "for update of t" : ""}`, [branchId]);
  tables.sort((a, b) => natural(a.name, b.name));
  const rules = await getRules(db, branchId);
  const res: Row[] = [...await db.query("select * from reservations where branch_id=$1 and status='held' and at > now() - interval '1 day'", [branchId]), ...await holds(db, branchId, rules)];
  return { tables, res, rules };
}
export const resTables = (r: Row): string[] => (Array.isArray(r.table_ids) ? r.table_ids : r.table_ids ? JSON.parse(r.table_ids) : r.table_id ? [r.table_id] : []);
export const resDur = (r: Row, rules: Rules) => r.duration_min ?? durationFor(rules, r.guests);

/** Time already taken on each table: people sitting now, tables being cleaned, and bookings. */
export function blocksOf(tables: Row[], res: Row[], rules: Rules, now: number, ignoreRes?: string) {
  const by = new Map<string, Block[]>(), byId = new Map(tables.map((t) => [t.id, t]));
  const add = (id: string, b: Block) => by.set(id, [...(by.get(id) ?? []), b]);
  for (const t of tables) {
    const p = t.merged_into ? byId.get(t.merged_into) ?? t : t;
    if (OCCUPIED.includes(t.status)) {
      const stay = durationFor(rules, p.covers ?? t.seats) * 60000, since = t.seated_at ? new Date(t.seated_at).getTime() : now;
      add(t.id, { start: now - 1, end: Math.max(now + 5 * 60000, since + stay) });
    } else if (t.status === "needs_cleaning") add(t.id, { start: now - 1, end: now + 5 * 60000 });
    else if (t.status === "reserved") add(t.id, { start: now - 1, end: now + rules.grace_min * 60000 });
  }
  for (const r of res) if (r.id !== ignoreRes) for (const id of resTables(r)) add(id, { start: new Date(r.at).getTime(), end: new Date(r.at).getTime() + resDur(r, rules) * 60000 });
  return by;
}
export type Option = { tableIds: string[]; names: string[]; capacity: number; spare: number; text: string; freeUntil: number | null };
export function options(tables: Row[], res: Row[], rules: Rules, guests: number, start: number, dur: number, now: number, ignoreRes?: string): Option[] {
  const blocks = blocksOf(tables, res, rules, now, ignoreRes), want: Block = { start, end: start + dur * 60000 };
  const out: Option[] = [];
  for (const c of candidates(tables as Tbl[], guests, rules.max_join)) {
    if (c.set.some((t) => (blocks.get(t.id) ?? []).some((b) => clashes(want, b, rules.buffer_min)))) continue;
    const next = c.set.flatMap((t) => (blocks.get(t.id) ?? []).filter((b) => b.start >= want.end)).map((b) => b.start - rules.buffer_min * 60000);
    out.push({ tableIds: c.set.map((t) => t.id), names: c.set.map((t) => t.name), capacity: c.capacity, spare: c.capacity - guests, text: wording(c.set, guests), freeUntil: next.length ? Math.min(...next) : null });
  }
  return out;
}
export const fmt = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
export function earliest(tables: Row[], res: Row[], rules: Rules, guests: number, from: number, dur: number, now: number) {
  for (let t = from; t <= from + 6 * 3600000; t += 5 * 60000) { const o = options(tables, res, rules, guests, t, dur, now); if (o.length) return { at: t, option: o[0] }; }
  return null;
}
export function guestCheck(guests: any, tables: Row[], rules: Rules) {
  need(Number.isInteger(guests) && guests >= 1 && guests <= 60, "Enter how many guests, from 1 to 60", "guests");
  const max = largestParty(tables as Tbl[], rules.max_join);
  need(guests <= max, `This branch can seat at most ${max} guests together. For a bigger group, ask the manager to plan it.`, "party_too_big");
}

/** Which table or tables should this party get. */
export async function suggest(db: Db, s: Session, a: { branchId: string; guests: number; at?: string }) {
  perm(s, "floor", "V", a.branchId); assertBranch(s, a.branchId);
  const { tables, res, rules } = await load(db, a.branchId), now = Date.now();
  guestCheck(a.guests, tables, rules);
  const start = a.at ? new Date(a.at).getTime() : now; need(Number.isFinite(start), "Pick a valid time", "bad_time");
  const dur = durationFor(rules, a.guests), o = options(tables, res, rules, a.guests, start, dur, now);
  const later = o.length ? null : earliest(tables, res, rules, a.guests, start, dur, now);
  return {
    stayMin: dur, options: o.slice(0, 4).map((x) => ({ ...x, freeUntil: x.freeUntil ? new Date(x.freeUntil).toISOString() : null })),
    nextFree: later ? { at: new Date(later.at).toISOString(), text: later.option.text, minutes: Math.round((later.at - start) / 60000) } : null,
    message: o.length ? null : later ? `No table is free for ${a.guests} right now. The earliest is ${fmt(later.at)} (${later.option.text}).` : `No table can take ${a.guests} in the next 6 hours.`,
  };
}

/** Bookable times on a date. */
export async function slots(db: Db, s: Session, a: { branchId: string; guests: number; date: string }) {
  perm(s, "floor", "V", a.branchId); assertBranch(s, a.branchId);
  need(/^\d{4}-\d{2}-\d{2}$/.test(a.date), "Pick a date", "bad_date");
  const { tables, res, rules } = await load(db, a.branchId), now = Date.now();
  guestCheck(a.guests, tables, rules);
  const dur = durationFor(rules, a.guests), out: any[] = [];
  need(new Date(`${a.date}T12:00:00${IST}`).getTime() <= now + rules.max_days_ahead * 86400000, `Bookings open ${rules.max_days_ahead} days ahead`, "too_far");
  for (let m = rules.open_hour * 60; m + dur <= rules.close_hour * 60; m += 30) {
    const at = new Date(`${a.date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00${IST}`).getTime();
    if (at < now - 60000) { out.push({ at: new Date(at).toISOString(), ok: false, why: "Time has passed" }); continue; }
    const o = options(tables, res, rules, a.guests, at, dur, now);
    out.push({ at: new Date(at).toISOString(), ok: o.length > 0, why: o.length ? null : "Fully booked", tableIds: o[0]?.tableIds, text: o[0]?.text });
  }
  return { stayMin: dur, bufferMin: rules.buffer_min, slots: out };
}

export async function reserve(db: Db, s: Session, a: { branchId: string; tableIds?: string[]; name: string; phone?: string; guests: number; at: string; note?: string }) {
  perm(s, "floor", "E", a.branchId); assertBranch(s, a.branchId);
  need(a.name?.trim(), "Enter the guest name", "name");
  need(!a.phone || /^[6-9]\d{9}$/.test(a.phone), "Enter a 10 digit mobile number", "phone");
  const at = new Date(a.at).getTime(); need(Number.isFinite(at), "Pick a date and time", "bad_time");
  return db.tx(async (tx) => {
    const { tables, res, rules } = await load(tx, a.branchId, true), now = Date.now();
    guestCheck(a.guests, tables, rules);
    need(at >= now - 60000, "Pick a time in the future", "past");
    need(at <= now + rules.max_days_ahead * 86400000, `Bookings open ${rules.max_days_ahead} days ahead`, "too_far");
    const dur = durationFor(rules, a.guests), hr = (ms: number) => Number(new Date(ms).toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })) % 24;
    const mins = (ms: number) => hr(ms) * 60 + Number(new Date(ms).toLocaleString("en-GB", { minute: "2-digit", timeZone: "Asia/Kolkata" }));
    need(mins(at) >= rules.open_hour * 60 && mins(at) + dur <= rules.close_hour * 60, `We take bookings between ${rules.open_hour}:00 and ${rules.close_hour}:00, and the meal must end by closing`, "closed");
    if (a.phone) need(!res.some((r) => r.phone === a.phone && Math.abs(new Date(r.at).getTime() - at) < resDur(r, rules) * 60000), "This phone number already has a booking at that time", "duplicate");
    const o = options(tables, res, rules, a.guests, at, dur, now);
    let pick: Option | undefined;
    if (a.tableIds?.length) {
      pick = o.find((x) => x.tableIds.length === a.tableIds!.length && x.tableIds.every((i) => a.tableIds!.includes(i)));
      if (!pick) {
        const ok = runs(tables as Tbl[], rules.max_join).find((r) => r.length === a.tableIds!.length && r.every((t) => a.tableIds!.includes(t.id)));
        need(ok, "Those tables cannot be joined. Joined tables must sit next to each other in one area.", "bad_join");
        need(capacityOf(ok.map((t) => t.seats)) >= a.guests, "Those tables are too small for this many guests", "too_small");
        throw conflict(`That table is already taken around that time (a gap of ${rules.buffer_min} minutes is kept between two parties)`, "table_held");
      }
    } else pick = o[0];
    if (!pick) {
      const e = earliest(tables, res, rules, a.guests, at, dur, now);
      throw conflict(e ? `Fully booked at that time. The next free time for ${a.guests} is ${fmt(e.at)}.` : "Fully booked around that time.", "full");
    }
    const r: any = (await tx.query("insert into reservations(tenant_id,branch_id,table_id,table_ids,name,phone,guests,at,duration_min,note) values($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10) returning *",
      [s.tenantId, a.branchId, pick.tableIds[0], JSON.stringify(pick.tableIds), a.name.trim(), a.phone ?? null, a.guests, new Date(at).toISOString(), dur, a.note?.trim() || null]))[0];
    await audit(tx, s, { action: "reservation_create", branchId: a.branchId, entity: "reservation", entityId: r.id, next: { tables: pick.names, guests: a.guests, at: r.at } });
    publish({ tenantId: s.tenantId, branchId: a.branchId, type: "table", data: {} });
    return { ...r, tables: pick.names };
  }).then(async (r: any) => {
    const when = new Date(r.at).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
    await notify.send(db, { tenantId: s.tenantId, branchId: a.branchId, phone: r.phone, template: "booking_ok", vars: { name: r.name, guests: r.guests, when, tables: r.tables.join(" + "), grace: (await getRules(db, a.branchId)).grace_min }, ref: r.id });
    return r;
  });
}

export async function listReservations(db: Db, s: Session, branchId: string) {
  perm(s, "floor", "V", branchId);
  const names = new Map((await db.query("select id, name from dining_tables where branch_id=$1", [branchId])).map((t: any) => [t.id, t.name]));
  const rows = await db.query("select * from reservations where branch_id=$1 and (status='held' or (status='no_show' and at > now() - interval '3 hours')) and at > now() - interval '3 hours' order by at", [branchId]);
  return rows.map((r: Row) => { const ids = resTables(r); return { ...r, table_ids: ids, tables: ids.map((i) => names.get(i)).filter(Boolean), table_name: ids.map((i) => names.get(i)).filter(Boolean).join(" + ") || null }; });
}

/** Put a party at a table or a joined set, now. Also used when a booked guest arrives. */
export async function seat(db: Db, s: Session, a: { branchId: string; guests?: number; tableIds?: string[]; reservationId?: string; waitId?: string }) {
  perm(s, "floor", "E", a.branchId); assertBranch(s, a.branchId);
  return db.tx(async (tx) => {
    const { tables, res, rules } = await load(tx, a.branchId, true), now = Date.now();
    let r: Row | undefined;
    if (a.reservationId) {
      r = await q1(tx, "select * from reservations where id=$1 and tenant_id=$2 for update", [a.reservationId, s.tenantId]);
      if (!r || r.branch_id !== a.branchId) throw notFound("Booking not found");
      need(["held", "no_show"].includes(r.status), `This booking is ${r.status.replace("_", " ")}`, "bad_booking");
      need(new Date(r.at).getTime() - now <= 30 * 60000, "This booking is more than 30 minutes away. Ask the guest to wait or change the booking.", "too_early");
    }
    let w: Row | undefined;
    if (a.waitId) {
      w = await q1(tx, "select * from waitlist where id=$1 and tenant_id=$2 for update", [a.waitId, s.tenantId]);
      if (!w || w.branch_id !== a.branchId) throw notFound("This guest is not on the waiting list");
      need(["waiting", "notified"].includes(w.status), `This guest is ${w.status.replace("_", " ")}`, "bad_wait");
    }
    const guests = a.guests ?? r?.guests ?? w?.guests; guestCheck(guests, tables, rules);
    const ids = a.tableIds?.length ? a.tableIds : r ? resTables(r) : w?.table_ids ? resTables(w) : [];
    need(ids.length, "Choose a table", "no_table");
    need(new Set(ids).size === ids.length, "A table was chosen twice", "dup_table");
    const set = runs(tables as Tbl[], rules.max_join).find((x) => x.length === ids.length && x.every((t) => ids.includes(t.id)));
    need(set, "Those tables cannot be joined. Joined tables must sit next to each other in one area.", "bad_join");
    need(capacityOf(set.map((t) => t.seats)) >= guests, `These tables seat ${capacityOf(set.map((t) => t.seats))}, but ${guests} guests are waiting`, "too_small");
    const byId = new Map(tables.map((t) => [t.id, t]));
    for (const t of set) {
      const row = byId.get(t.id)!;
      need(row.status === "free" || (row.status === "reserved" && !!r), `Table ${t.name} is ${String(row.status).replace("_", " ")}`, "table_busy");
      need(!(await q1(tx, "select 1 from orders where table_id=$1 and status not in ('paid','cancelled','refunded')", [t.id])), `Table ${t.name} still has an open bill`, "open_order");
    }
    const dur = durationFor(rules, guests), blocks = blocksOf(tables.map((t) => (set.some((x) => x.id === t.id) ? { ...t, status: t.status === "reserved" ? "free" : t.status } : t)), res, rules, now, r?.id);
    for (const t of set) if ((blocks.get(t.id) ?? []).some((b) => clashes({ start: now, end: now + dur * 60000 }, b, 0) )) {
      const b = (blocks.get(t.id) ?? []).find((b) => clashes({ start: now, end: now + dur * 60000 }, b, 0))!;
      if (b.start > now) throw conflict(`Table ${t.name} is booked from ${fmt(b.start)}. Seating ${guests} now leaves only ${Math.max(0, Math.round((b.start - now) / 60000))} minutes. Pick another table or ask the guests.`, "booked_soon");
    }
    const [primary, ...rest] = set;
    await tx.query("update dining_tables set status='seated', covers=$2, seated_at=now(), merged_into=null where id=$1", [primary.id, guests]);
    for (const t of rest) await tx.query("update dining_tables set status='seated', covers=null, seated_at=now(), merged_into=$2 where id=$1", [t.id, primary.id]);
    if (r) await tx.query("update reservations set status='seated', seated_at=now() where id=$1", [r.id]);
    if (w) await tx.query("update waitlist set status='seated', seated_at=now(), ended_at=now(), table_ids=$2::jsonb where id=$1", [w.id, JSON.stringify(set.map((t) => t.id))]);
    await audit(tx, s, { action: "table_seat", branchId: a.branchId, entity: "table", entityId: primary.id, next: { guests, tables: set.map((t) => t.name), reservation: r?.id ?? null, waitlist: w?.id ?? null } });
    publish({ tenantId: s.tenantId, branchId: a.branchId, type: "table", data: {} });
    return { tableId: primary.id, names: set.map((t) => t.name), guests };
  });
}

export async function cancelReservation(db: Db, s: Session, id: string) {
  const r = await q1(db, "select * from reservations where id=$1 and tenant_id=$2", [id, s.tenantId]);
  if (!r) throw notFound("Booking not found");
  perm(s, "floor", "E", r.branch_id);
  need(["held", "no_show"].includes(r.status), `This booking is already ${r.status.replace("_", " ")}`, "bad_booking");
  await db.query("update reservations set status='cancelled' where id=$1", [id]);
  await audit(db, s, { action: "reservation_cancel", branchId: r.branch_id, entity: "reservation", entityId: id });
  await notify.send(db, { tenantId: s.tenantId, branchId: r.branch_id, phone: r.phone, template: "booking_cancelled", vars: { when: new Date(r.at).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) }, ref: id });
  publish({ tenantId: s.tenantId, branchId: r.branch_id, type: "table", data: {} });
  return { ok: true };
}

/** Time rules that run by themselves: late guests, paid tables, cleaned tables. Safe to repeat. */
export async function sweep(db: Db, s: Session, branchId: string) {
  const rules = await getRules(db, branchId); let changed = 0;
  const ns = await db.query("update reservations set status='no_show' where branch_id=$1 and status='held' and at + ($2 || ' minutes')::interval < now() returning id", [branchId, String(rules.grace_min)]);
  changed += ns.length;
  const gone = await db.query("update waitlist set status='no_show', ended_at=now() where branch_id=$1 and status='notified' and notified_at + ($2 || ' minutes')::interval < now() returning id, no, name, phone", [branchId, String(rules.grace_min)]);
  changed += gone.length;
  for (const g of gone) await notify.send(db, { tenantId: s.tenantId, branchId, phone: g.phone, template: "wait_released", vars: { name: g.name, no: g.no }, ref: g.id });
  if (process.env.NOTIFY_PROVIDER) await notify.retry(db, branchId).catch(() => 0);
  const toClean = await db.query(`update dining_tables t set status='needs_cleaning' where t.branch_id=$1 and t.status='paid' and t.merged_into is null
    and coalesce((select max(at) from table_log l where l.table_id=t.id and l.status='paid'), now() - interval '1 day') + ($2 || ' minutes')::interval < now() returning id`, [branchId, String(rules.paid_to_clean_min)]);
  changed += toClean.length;
  if (rules.auto_free_min > 0) {
    const open = "select 1 from orders o where o.table_id=t.id and o.status not in ('paid','cancelled','refunded')";
    const fr = await db.query(`update dining_tables t set status='free', covers=null, seated_at=null, captain_id=null where t.branch_id=$1 and t.status='needs_cleaning' and t.merged_into is null and not exists (${open})
      and coalesce((select max(at) from table_log l where l.table_id=t.id and l.status='needs_cleaning'), now() - interval '1 day') + ($2 || ' minutes')::interval < now() returning id`, [branchId, String(rules.auto_free_min)]);
    changed += fr.length;
  }
  if (changed) { await audit(db, s, { action: "table_auto", branchId, entity: "branch", entityId: branchId, next: { late: ns.length, cleaning: toClean.length } }); publish({ tenantId: s.tenantId, branchId, type: "table", data: {} }); }
  return changed;
}

/** Adds timers, free-until and join details to the tables on the floor screen. */
export function annotate(tables: Row[], res: Row[], rules: Rules, tenantHoldMin: number, now = Date.now()) {
  const byId = new Map(tables.map((t) => [t.id, t]));
  return tables.map((t) => {
    const mine = res.filter((r) => resTables(r).includes(t.id) && new Date(r.at).getTime() + resDur(r, rules) * 60000 > now).sort((x, y) => +new Date(x.at) - +new Date(y.at));
    const nextRes = mine.find((r) => new Date(r.at).getTime() + rules.grace_min * 60000 > now);
    let status = t.status;
    if (status === "free" && nextRes && new Date(nextRes.at).getTime() - now <= Math.max(tenantHoldMin, rules.buffer_min) * 60000) status = "reserved";
    const p = t.merged_into ? byId.get(t.merged_into) : null;
    const stayMin = durationFor(rules, (p ?? t).covers ?? t.seats);
    const since = (p ?? t).seated_at ? new Date((p ?? t).seated_at).getTime() : null;
    const minutes = since ? Math.floor((now - since) / 60000) : null;
    const freeUntil = status === "free" && nextRes ? new Date(nextRes.at).getTime() - rules.buffer_min * 60000 : null;
    const kids = tables.filter((k) => k.merged_into === t.id).map((k) => k.name);
    return {
      ...t, status, minutes, stay_min: since && OCCUPIED.includes(t.status) ? stayMin : null, overdue: since != null && OCCUPIED.includes(t.status) && minutes! > stayMin,
      free_until: freeUntil && freeUntil > now ? new Date(freeUntil).toISOString() : null, free_for_min: freeUntil && freeUntil > now ? Math.round((freeUntil - now) / 60000) : null,
      joined_to: p?.name ?? null, joined_with: kids,
      reservation: nextRes ? { name: nextRes.name, at: nextRes.at, guests: nextRes.guests, hold: !!nextRes.hold } : null,
    };
  });
}
/** Tables held for guests on the waiting list who have been called. They look like a booking that started when the guest was called. */
export async function holds(db: Db, branchId: string, rules: Rules): Promise<Row[]> {
  const w: Row[] = await db.query("select * from waitlist where branch_id=$1 and status='notified' and table_ids is not null", [branchId]);
  return w.map((x) => ({ id: x.id, name: x.name, phone: null, guests: x.guests, at: x.notified_at, duration_min: durationFor(rules, x.guests), table_ids: x.table_ids, table_id: null, status: "held", hold: true }));
}
export async function resForBranch(db: Db, branchId: string) {
  const rules = await getRules(db, branchId);
  return { res: [...await db.query("select * from reservations where branch_id=$1 and status='held' and at > now() - interval '1 day'", [branchId]), ...await holds(db, branchId, rules)], rules };
}
