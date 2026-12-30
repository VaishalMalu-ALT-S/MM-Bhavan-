import type { Db } from "../db.ts";
import { AppError, bad, conflict, notFound, assertBranch, type Session } from "../core.ts";

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const q1 = async <T = any>(db: Db, sql: string, p: any[] = []) => (await db.query<T>(sql, p))[0];

export async function raise(db: Db, tenantId: string, branchId: string | null, kind: string, message: string, ref: string, severity = "warn") {
  await db.query("insert into alerts(tenant_id,branch_id,kind,message,ref,severity) values($1,$2,$3,$4,$5,$6) on conflict (tenant_id,kind,ref) do nothing", [tenantId, branchId, kind, message, ref, severity]);
}
export async function loadTenant(db: Db, id: string) {
  const t = await q1(db, "select * from tenants where id=$1", [id]);
  if (!t) throw notFound("Tenant not found");
  return t;
}
export async function loadBranch(db: Db, s: Session, id: string) {
  assertBranch(s, id);
  const b = await q1(db, "select * from branches where id=$1 and tenant_id=$2", [id, s.tenantId]);
  if (!b) throw notFound("Branch not found");
  return b;
}
export async function loadOrder(db: Db, s: Session, id: string, lock = true) {
  const o = await q1(db, `select * from orders where id=$1 and tenant_id=$2 ${lock ? "for update" : ""}`, [id, s.tenantId]);
  if (!o) throw notFound("Order not found");
  assertBranch(s, o.branch_id);
  return o;
}
export function need(cond: any, msg: string, code = "invalid"): asserts cond { if (!cond) throw bad(msg, code); }
export { AppError, bad, conflict, notFound };
