// Floor layout editor: places, adds, changes and removes tables and areas (BR-FLR-*).
import type { Db } from "../db.ts";
import { audit, require as perm, assertBranch, type Session } from "../core.ts";
import { publish } from "../bus.ts";
import { q1, need, conflict, notFound } from "./common.ts";

const W = 1000;   // the floor canvas is 1000 units wide
const tell = (s: Session, branchId: string) => publish({ tenantId: s.tenantId, branchId, type: "table", data: {} });
const snap = (n: number) => Math.round(n / 10) * 10;
async function tableOf(db: Db, s: Session, id: string, lock = false) {
  const t = await q1(db, `select * from dining_tables where id=$1 and tenant_id=$2 ${lock ? "for update" : ""}`, [id, s.tenantId]);
  if (!t) throw notFound("Table not found");
  perm(s, "floor", "A", t.branch_id);
  return t;
}
async function busy(db: Db, t: any) {
  if (t.status !== "free") return `Table ${t.name} is ${String(t.status).replace("_", " ")}`;
  if (await q1(db, "select 1 from orders where table_id=$1 and status not in ('paid','cancelled','refunded')", [t.id])) return `Table ${t.name} has an open bill`;
  if (await q1(db, "select 1 from reservations where status='held' and (table_id=$1 or table_ids @> to_jsonb($2::text))", [t.id, t.id])) return `Table ${t.name} has an upcoming booking`;
  return null;
}

export async function saveLayout(db: Db, s: Session, a: { branchId: string; positions: { id: string; x: number; y: number }[] }) {
  perm(s, "floor", "A", a.branchId); assertBranch(s, a.branchId);
  need(Array.isArray(a.positions) && a.positions.length > 0 && a.positions.length <= 500, "Nothing to save", "empty");
  return db.tx(async (tx) => {
    const areas = new Map((await tx.query("select id, height from floor_areas where branch_id=$1", [a.branchId])).map((r: any) => [r.id, r.height]));
    for (const p of a.positions) {
      need(Number.isFinite(p.x) && Number.isFinite(p.y), "A table has no position", "bad_position");
      const t = await q1(tx, "select id, area_id from dining_tables where id=$1 and branch_id=$2 and tenant_id=$3", [p.id, a.branchId, s.tenantId]);
      if (!t) throw notFound("A table in this layout no longer exists. Reload and try again.");
      const x = Math.min(W - 150, Math.max(0, snap(p.x))), y = Math.min((areas.get(t.area_id) ?? 380) - 150, Math.max(0, snap(p.y)));
      await tx.query("update dining_tables set x=$2, y=$3, placed=true where id=$1", [p.id, x, y]);
    }
    await audit(tx, s, { action: "floor_layout", branchId: a.branchId, entity: "branch", entityId: a.branchId, next: { moved: a.positions.length } });
    tell(s, a.branchId);
    return { saved: a.positions.length };
  });
}

export async function addTable(db: Db, s: Session, a: { branchId: string; areaId: string; name: string; seats: number; x?: number; y?: number }) {
  perm(s, "floor", "A", a.branchId); assertBranch(s, a.branchId);
  const name = String(a.name ?? "").trim();
  need(name && name.length <= 12, "Give the table a short name, up to 12 characters", "name");
  need(Number.isInteger(a.seats) && a.seats >= 1 && a.seats <= 20, "Seats must be from 1 to 20", "seats");
  const area = await q1(db, "select * from floor_areas where id=$1 and branch_id=$2 and tenant_id=$3", [a.areaId, a.branchId, s.tenantId]);
  if (!area) throw notFound("Area not found");
  if (await q1(db, "select 1 from dining_tables where branch_id=$1 and lower(name)=lower($2)", [a.branchId, name])) throw conflict(`There is already a table named ${name}`, "dup_name");
  const t = (await db.query("insert into dining_tables(tenant_id,branch_id,area_id,name,seats,x,y,placed) values($1,$2,$3,$4,$5,$6,$7,true) returning *",
    [s.tenantId, a.branchId, a.areaId, name, a.seats, snap(a.x ?? 40), snap(a.y ?? 60)]))[0];
  await audit(db, s, { action: "table_add", branchId: a.branchId, entity: "table", entityId: t.id, next: { name, seats: a.seats } });
  tell(s, a.branchId); return t;
}

export async function updateTable(db: Db, s: Session, a: { id: string; name?: string; seats?: number; joinable?: boolean; areaId?: string }) {
  return db.tx(async (tx) => {
    const t = await tableOf(tx, s, a.id, true), next: any = {};
    if (a.name !== undefined && a.name.trim() !== t.name) {
      const name = a.name.trim(); need(name && name.length <= 12, "Give the table a short name, up to 12 characters", "name");
      if (await q1(tx, "select 1 from dining_tables where branch_id=$1 and lower(name)=lower($2) and id<>$3", [t.branch_id, name, t.id])) throw conflict(`There is already a table named ${name}`, "dup_name");
      next.name = name;
    }
    if (a.seats !== undefined && a.seats !== t.seats) {
      need(Number.isInteger(a.seats) && a.seats >= 1 && a.seats <= 20, "Seats must be from 1 to 20", "seats");
      const b = await busy(tx, t); if (b) throw conflict(`${b}. Change the seats once it is free and has no booking.`, "table_busy");
      next.seats = a.seats;
    }
    if (a.joinable !== undefined && a.joinable !== t.joinable) {
      if (!a.joinable && t.merged_into) throw conflict("This table is joined right now", "joined");
      next.joinable = a.joinable;
    }
    if (a.areaId && a.areaId !== t.area_id) {
      const area = await q1(tx, "select 1 from floor_areas where id=$1 and branch_id=$2", [a.areaId, t.branch_id]); if (!area) throw notFound("Area not found");
      const b = await busy(tx, t); if (b) throw conflict(`${b}. Move it once it is free and has no booking.`, "table_busy");
      next.area_id = a.areaId; next.x = 40; next.y = 60;
    }
    const keys = Object.keys(next); if (!keys.length) return t;
    await tx.query(`update dining_tables set ${keys.map((k, i) => `${k}=$${i + 2}`).join(",")}${next.area_id ? ", placed=true" : ""} where id=$1`, [t.id, ...keys.map((k) => next[k])]);
    await audit(tx, s, { action: "table_edit", branchId: t.branch_id, entity: "table", entityId: t.id, old: { name: t.name, seats: t.seats, joinable: t.joinable }, next });
    tell(s, t.branch_id); return { ...t, ...next };
  });
}

export async function deleteTable(db: Db, s: Session, id: string) {
  return db.tx(async (tx) => {
    const t = await tableOf(tx, s, id, true);
    const b = await busy(tx, t); if (b) throw conflict(`${b}, so it cannot be removed now.`, "table_busy");
    if (await q1(tx, "select 1 from orders where table_id=$1", [id]) || await q1(tx, "select 1 from reservations where table_id=$1 or table_ids @> to_jsonb($2::text)", [id, id]))
      throw conflict(`Table ${t.name} has past bills or bookings, so it cannot be deleted. Rename it or keep it.`, "has_history");
    await tx.query("delete from table_log where table_id=$1", [id]);
    await tx.query("delete from dining_tables where id=$1", [id]);
    await audit(tx, s, { action: "table_delete", branchId: t.branch_id, entity: "table", entityId: id, old: { name: t.name, seats: t.seats } });
    tell(s, t.branch_id); return { ok: true };
  });
}

export async function addArea(db: Db, s: Session, a: { branchId: string; name: string; height?: number }) {
  perm(s, "floor", "A", a.branchId); assertBranch(s, a.branchId);
  const name = String(a.name ?? "").trim(); need(name && name.length <= 40, "Give the area a name", "name");
  const height = a.height ?? 380; need(Number.isInteger(height) && height >= 240 && height <= 1600, "Height must be from 240 to 1600", "height");
  if (await q1(db, "select 1 from floor_areas where branch_id=$1 and lower(name)=lower($2)", [a.branchId, name])) throw conflict(`There is already an area named ${name}`, "dup_name");
  const sort = (await q1(db, "select coalesce(max(sort),0)+1 n from floor_areas where branch_id=$1", [a.branchId])).n;
  const r = (await db.query("insert into floor_areas(tenant_id,branch_id,name,sort,height) values($1,$2,$3,$4,$5) returning *", [s.tenantId, a.branchId, name, sort, height]))[0];
  await audit(db, s, { action: "area_add", branchId: a.branchId, entity: "area", entityId: r.id, next: { name } });
  tell(s, a.branchId); return r;
}
export async function updateArea(db: Db, s: Session, a: { id: string; name?: string; height?: number }) {
  const r = await q1(db, "select * from floor_areas where id=$1 and tenant_id=$2", [a.id, s.tenantId]); if (!r) throw notFound("Area not found");
  perm(s, "floor", "A", r.branch_id);
  const name = a.name !== undefined ? a.name.trim() : r.name, height = a.height ?? r.height;
  need(name && name.length <= 40, "Give the area a name", "name"); need(Number.isInteger(height) && height >= 240 && height <= 1600, "Height must be from 240 to 1600", "height");
  if (name !== r.name && await q1(db, "select 1 from floor_areas where branch_id=$1 and lower(name)=lower($2) and id<>$3", [r.branch_id, name, r.id])) throw conflict(`There is already an area named ${name}`, "dup_name");
  const low = await q1(db, "select max(y) m from dining_tables where area_id=$1", [r.id]);
  need(!low?.m || height >= low.m + 150, "A table sits below that height. Move it up first.", "height");
  await db.query("update floor_areas set name=$2, height=$3 where id=$1", [r.id, name, height]);
  await audit(db, s, { action: "area_edit", branchId: r.branch_id, entity: "area", entityId: r.id, old: { name: r.name, height: r.height }, next: { name, height } });
  tell(s, r.branch_id); return { ...r, name, height };
}
export async function deleteArea(db: Db, s: Session, id: string) {
  const r = await q1(db, "select * from floor_areas where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!r) throw notFound("Area not found");
  perm(s, "floor", "A", r.branch_id);
  if (await q1(db, "select 1 from dining_tables where area_id=$1", [id])) throw conflict("Move or delete the tables in this area first", "area_not_empty");
  await db.query("delete from floor_areas where id=$1", [id]);
  await audit(db, s, { action: "area_delete", branchId: r.branch_id, entity: "area", entityId: id, old: { name: r.name } });
  tell(s, r.branch_id); return { ok: true };
}
