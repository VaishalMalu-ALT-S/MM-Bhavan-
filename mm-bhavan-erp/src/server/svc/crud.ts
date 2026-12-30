// Switch off, reopen and remove for records that could only be created or edited before.
import type { Db } from "../db.ts";
import { audit, require as perm, type Session } from "../core.ts";
import * as crm from "./crm.ts";
import { q1, need, conflict, notFound } from "./common.ts";

export async function setVendorActive(db: Db, s: Session, id: string, active: boolean) {
  perm(s, "purchase", "E");
  const v = await q1(db, "select * from vendors where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!v) throw notFound("Vendor not found");
  await db.query("update vendors set active=$2 where id=$1", [id, !!active]);
  await audit(db, s, { action: active ? "vendor_activate" : "vendor_deactivate", entity: "vendor", entityId: id, old: { name: v.name } });
  return { ok: true };
}
export async function setCreditActive(db: Db, s: Session, id: string, active: boolean) {
  perm(s, "collections", "A");
  const c = await q1(db, "select * from credit_accounts where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!c) throw notFound("Credit account not found");
  if (!active) {
    const row = ((await crm.creditAccounts(db, s)) as any[]).find((r) => r.id === id); const owed = row ? { due: Number(row.outstanding) } : null;
    need(!owed || owed.due <= 0.005, "This account still owes money. Collect it before closing the account.", "has_balance");
  }
  await db.query("update credit_accounts set active=$2 where id=$1", [id, !!active]);
  await audit(db, s, { action: active ? "credit_reopen" : "credit_close", entity: "credit_account", entityId: id, old: { name: c.name } });
  return { ok: true };
}
/** Only a material nothing has ever used can be removed. Otherwise history would lose its meaning. */
export async function deleteMaterial(db: Db, s: Session, id: string) {
  perm(s, "inventory", "A");
  const m = await q1(db, "select * from materials where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!m) throw notFound("Material not found");
  try { await db.query("delete from materials where id=$1", [id]); }
  catch (e: any) { if (e.code === "23503" || /foreign key|violates/.test(e.message)) throw conflict("This material is used in recipes, stock or purchases, so it cannot be removed.", "in_use"); throw e; }
  await audit(db, s, { action: "material_delete", entity: "material", entityId: id, old: { name: m.name } });
  return { ok: true };
}
