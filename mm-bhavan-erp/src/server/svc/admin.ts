// Users & Roles (Module 16), Branch Setup (Module 17), Settings (Module 18), platform tenants.
import type { Db } from "../db.ts";
import { audit, require as perm, requireApproval, scopeBranches, assertBranch, hashSecret, verifySecret, verifyPinUnique, newTotpSecret, encrypt, maskKey, signToken, AppError, DEFAULT_MATRIX, ROLE_META, MODULES, RANK, type Session, type Level } from "../core.ts";
import { q1, need, bad, conflict, notFound, loadTenant, loadBranch, raise } from "./common.ts";
import { businessDate } from "../../lib/billing.ts";

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const FSSAI = /^[0-9]{14}$/;

// ---------------------------------------------------------------- users & roles
export async function users(db: Db, s: Session) {
  perm(s, "users", "V");
  const rows = await db.query(`select u.id, u.staff_code, u.name, u.email, u.phone, u.lang, u.active, u.two_step, (u.pin_hash is not null) has_pin, u.locked_until,
     (select json_agg(json_build_object('id', ur.id, 'role', r.name, 'roleKey', r.key, 'roleId', r.id, 'branchId', ur.branch_id, 'branch', b.name, 'franchiseId', ur.franchise_group_id)) from user_roles ur join roles r on r.id=ur.role_id left join branches b on b.id=ur.branch_id where ur.user_id=u.id) roles
     from users u where u.tenant_id=$1 order by u.active desc, u.name`, [s.tenantId]);
  // a franchise owner sees only their own staff (BR-ROLE-03)
  const all = s.roles.some((r) => r.cover === "all");
  return all ? rows : rows.filter((u: any) => (u.roles ?? []).some((r: any) => r.branchId && s.branchIds.includes(r.branchId)));
}
export async function rolesList(db: Db, s: Session) {
  perm(s, "users", "V");
  return db.query("select * from roles where tenant_id=$1 and key <> 'platform_admin' order by is_custom, name", [s.tenantId]);
}
async function ensureRoleScope(tx: Db, s: Session, roleId: string, branchId?: string | null, franchiseId?: string | null) {
  const r = await q1(tx, "select * from roles where id=$1 and tenant_id=$2", [roleId, s.tenantId]);
  if (!r) throw notFound("Role not found");
  need(r.key !== "platform_admin", "Platform roles are not assigned here", "forbidden");
  if (r.level === "branch") need(branchId, "Choose a branch for this role", "branch_required");
  if (r.level === "franchise") need(franchiseId, "Choose a franchise group for this role", "franchise_required");
  if (branchId) { assertBranch(s, branchId); }
  // you cannot hand out more reach than you have (franchise owners only grant inside their own branches)
  if (!s.roles.some((x) => x.cover === "all")) need(r.level === "branch" && branchId && s.branchIds.includes(branchId), "You can assign branch roles in your own branches only", "scope");
  return r;
}
export async function saveUser(db: Db, s: Session, a: { id?: string; staffCode: string; name: string; email?: string; phone?: string; lang?: string; pin?: string; password?: string; twoStep?: boolean; assign?: { roleId: string; branchId?: string | null; franchiseGroupId?: string | null }[]; active?: boolean }) {
  return db.tx(async (tx) => {
    perm(s, "users", "E");
    need(/^[A-Za-z0-9]{2,12}$/.test(a.staffCode ?? ""), "Staff code is 2 to 12 letters or digits", "bad_code");
    need(a.name?.trim(), "Enter a name");
    if (a.email) need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email), "Enter a valid email", "bad_email");
    if (a.pin !== undefined && a.pin !== "") {
      need(/^\d{4,6}$/.test(a.pin), "A PIN is 4 to 6 digits", "bad_pin");
      if (await verifyPinUnique(tx, s.tenantId, a.pin, a.id)) throw conflict("That PIN is already used by someone else. PINs are personal.", "pin_taken");   // BR-USR-02
    }
    if (a.password) need(a.password.length >= 10 && /[A-Za-z]/.test(a.password) && /\d/.test(a.password), "Password needs 10 or more characters with letters and digits", "weak_password");
    let id = a.id;
    try {
      if (id) {
        const old = await q1(tx, "select * from users where id=$1 and tenant_id=$2", [id, s.tenantId]);
        if (!old) throw notFound("User not found");
        await tx.query("update users set staff_code=$2,name=$3,email=$4,phone=$5,lang=coalesce($6,lang),two_step=coalesce($7,two_step),active=coalesce($8,active) where id=$1", [id, a.staffCode, a.name.trim(), a.email ?? null, a.phone ?? null, a.lang ?? null, a.twoStep ?? null, a.active ?? null]);
        if (a.active === false) { await tx.query("update sessions set revoked=true where user_id=$1", [id]); }   // deactivated users keep their history
      } else id = (await tx.query("insert into users(tenant_id,staff_code,name,email,phone,lang,two_step) values($1,$2,$3,$4,$5,coalesce($6,'en'),coalesce($7,false)) returning id", [s.tenantId, a.staffCode, a.name.trim(), a.email ?? null, a.phone ?? null, a.lang ?? null, a.twoStep ?? null]))[0].id;
    } catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("That staff code is already used", "duplicate_code"); throw e; }
    if (a.pin) await tx.query("update users set pin_hash=$2, failed_pins=0, locked_until=null where id=$1", [id, hashSecret(a.pin)]);
    if (a.password) await tx.query("update users set password_hash=$2 where id=$1", [id, hashSecret(a.password)]);
    if (a.twoStep) await tx.query("update users set totp_secret=coalesce(totp_secret,$2) where id=$1", [id, newTotpSecret()]);
    for (const as of a.assign ?? []) {
      await ensureRoleScope(tx, s, as.roleId, as.branchId, as.franchiseGroupId);
      await tx.query("insert into user_roles(tenant_id,user_id,role_id,branch_id,franchise_group_id) values($1,$2,$3,$4,$5) on conflict do nothing", [s.tenantId, id, as.roleId, as.branchId ?? null, as.franchiseGroupId ?? null]);
    }
    await audit(tx, s, { action: a.id ? "user_edit" : "user_create", entity: "user", entityId: id, next: { staffCode: a.staffCode, roles: a.assign?.length ?? 0, pinChanged: !!a.pin } });
    return { id };
  });
}
export async function removeRoleAssignment(db: Db, s: Session, userRoleId: string) {
  perm(s, "users", "E");
  const ur = await q1(db, "select * from user_roles where id=$1 and tenant_id=$2", [userRoleId, s.tenantId]);
  if (!ur) throw notFound("Assignment not found");
  if (ur.branch_id) assertBranch(s, ur.branch_id); else need(s.roles.some((r) => r.cover === "all"), "Only head office changes tenant roles", "scope");
  await db.query("delete from user_roles where id=$1", [userRoleId]);
  await audit(db, s, { action: "role_unassign", entity: "user", entityId: ur.user_id });
  return { ok: true };
}
/** Custom role from the permission grid. Takes effect at next sign-in (AC-USR-02). */
export async function saveRole(db: Db, s: Session, a: { id?: string; name: string; level: "tenant" | "franchise" | "branch"; permissions: Record<string, Level>; discountLimitPct?: number; refundLimit?: number; cashDiffLimit?: number; canApprove?: boolean }) {
  perm(s, "users", "F");
  need(a.name?.trim(), "Enter a role name");
  for (const [m, l] of Object.entries(a.permissions)) { need((MODULES as readonly string[]).includes(m), `Unknown module ${m}`); need(l === "" || l in RANK, "Permission must be V, E, A or F"); }
  need((a.discountLimitPct ?? 0) >= 0 && (a.discountLimitPct ?? 0) <= 100, "Discount limit is 0 to 100");
  const key = "custom_" + a.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  let id = a.id;
  if (id) {
    const r = await q1(db, "select * from roles where id=$1 and tenant_id=$2", [id, s.tenantId]);
    if (!r) throw notFound("Role not found");
    await db.query("update roles set name=$2, permissions=$3, discount_limit_pct=$4, refund_limit=$5, cash_diff_limit=$6, can_approve=$7 where id=$1", [id, a.name, JSON.stringify(a.permissions), a.discountLimitPct ?? 0, a.refundLimit ?? 0, a.cashDiffLimit ?? 0, !!a.canApprove]);
    await audit(db, s, { action: "role_edit", entity: "role", entityId: id, old: r.permissions, next: a.permissions });
  } else {
    try { id = (await db.query("insert into roles(tenant_id,key,name,level,is_custom,discount_limit_pct,refund_limit,cash_diff_limit,can_approve,permissions) values($1,$2,$3,$4,true,$5,$6,$7,$8,$9) returning id", [s.tenantId, key, a.name, a.level, a.discountLimitPct ?? 0, a.refundLimit ?? 0, a.cashDiffLimit ?? 0, !!a.canApprove, JSON.stringify(a.permissions)]))[0].id; }
    catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("A role with this name exists", "duplicate_role"); throw e; }
    await audit(db, s, { action: "role_create", entity: "role", entityId: id, next: a.permissions });
  }
  return { id };
}
export async function permissionMatrix(db: Db, s: Session) {
  perm(s, "users", "V");
  return { modules: MODULES, roles: await rolesList(db, s) };
}
export async function devices(db: Db, s: Session, branchId?: string) {
  perm(s, "users", "V");
  return db.query("select d.*, b.name branch, c.name counter, (d.last_seen is not null and d.last_seen < now() - interval '15 minutes') stale from devices d join branches b on b.id=d.branch_id left join counters c on c.id=d.counter_id where d.tenant_id=$1 and d.branch_id = any($2::uuid[]) order by b.name, d.kind, d.name", [s.tenantId, scopeBranches(s, branchId)]);
}
/** Register a device to a branch. Returns a token the device keeps; unknown devices cannot sign in (Module 16). */
export async function registerDevice(db: Db, s: Session, a: { branchId: string; counterId?: string; kind: "pos" | "captain" | "kds" | "printer" | "drawer" | "display"; name: string; station?: string; paperMm?: 58 | 80 }) {
  perm(s, "branch", "E", a.branchId);
  need(a.name?.trim(), "Name the device");
  need([58, 80].includes(a.paperMm ?? 80), "Paper is 58 or 80 mm");
  let id: string;
  try { id = (await db.query("insert into devices(tenant_id,branch_id,counter_id,kind,name,station,paper_mm) values($1,$2,$3,$4,$5,$6,$7) returning id", [s.tenantId, a.branchId, a.counterId ?? null, a.kind, a.name.trim(), a.station ?? null, a.paperMm ?? 80]))[0].id; }
  catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("A device with this name exists", "duplicate"); throw e; }
  await audit(db, s, { action: "device_register", branchId: a.branchId, entity: "device", entityId: id });
  return { id, deviceToken: signToken({ d: id }, 3650 * 86400) };
}
export async function setDeviceActive(db: Db, s: Session, id: string, active: boolean) {
  const d = await q1(db, "select * from devices where id=$1 and tenant_id=$2", [id, s.tenantId]);
  if (!d) throw notFound("Device not found");
  perm(s, "branch", "E", d.branch_id);
  await db.query("update devices set active=$2 where id=$1", [id, active]);
  await audit(db, s, { action: active ? "device_enable" : "device_disable", branchId: d.branch_id, entity: "device", entityId: id });
  return { ok: true };
}
export async function heartbeat(db: Db, s: Session) {
  if (!s.deviceId) return { ok: true };
  await db.query("update devices set last_seen=now() where id=$1", [s.deviceId]);
  return { ok: true };
}
export async function auditLog(db: Db, s: Session, f: { action?: string; userId?: string; from?: string; to?: string; branchId?: string; limit?: number }) {
  perm(s, "users", "V");
  const b = scopeBranches(s, f.branchId);
  return db.query(`select a.id, a.at, a.action, a.entity, a.entity_id, a.reason, a.old_value, a.new_value, u.name by_name, ap.name approver_name, d.name device, br.name branch from audit_logs a left join users u on u.id=a.user_id left join users ap on ap.id=a.approver_id left join devices d on d.id=a.device_id left join branches br on br.id=a.branch_id
    where a.tenant_id=$1 and (a.branch_id is null or a.branch_id = any($2::uuid[])) and ($3::text is null or a.action=$3) and ($4::uuid is null or a.user_id=$4) and ($5::date is null or a.at::date >= $5) and ($6::date is null or a.at::date <= $6) order by a.id desc limit $7`, [s.tenantId, b, f.action ?? null, f.userId ?? null, f.from ?? null, f.to ?? null, Math.min(f.limit ?? 150, 500)]);
}
export async function grantSupportAccess(db: Db, s: Session, hours: number) {
  perm(s, "settings", "F");
  need(hours > 0 && hours <= 72, "Choose 1 to 72 hours");
  await db.query("update tenants set support_access_until = now() + ($2 || ' hours')::interval where id=$1", [s.tenantId, String(hours)]);   // BR-USR-03
  await audit(db, s, { action: "support_access_granted", entity: "tenant", entityId: s.tenantId, next: { hours } });
  return { ok: true };
}

// ---------------------------------------------------------------- branch setup
export async function branches(db: Db, s: Session) {
  perm(s, "branch", "V");
  const rows = await db.query(`select b.*, g.name franchise, pl.name price_list,
      (select count(*)::int from counters c where c.branch_id=b.id) counters, (select count(*)::int from devices d where d.branch_id=b.id) devices, (select count(*)::int from dining_tables t where t.branch_id=b.id) tables,
      (b.fssai_expiry is not null and b.fssai_expiry <= current_date + 60) fssai_soon
     from branches b left join franchise_groups g on g.id=b.franchise_group_id left join price_lists pl on pl.id=b.price_list_id where b.tenant_id=$1 and b.id = any($2::uuid[]) order by b.code`, [s.tenantId, s.branchIds]);
  return rows;
}
export async function franchiseGroups(db: Db, s: Session) { perm(s, "branch", "V"); return db.query("select * from franchise_groups where tenant_id=$1 order by name", [s.tenantId]); }
export async function saveFranchise(db: Db, s: Session, a: { id?: string; name: string; ownerName?: string; agreementRef?: string; royaltyPct: number; marketingPct: number; minMonthly?: number; softwareFee?: number; includesAggregator?: boolean; customerDataOwner?: "brand" | "franchisee"; canAddLocalItems?: boolean }) {
  perm(s, "branch", "F");
  need(a.name?.trim(), "Enter the franchise group name");
  need(a.royaltyPct >= 0 && a.royaltyPct <= 50 && a.marketingPct >= 0 && a.marketingPct <= 20, "Check the royalty and marketing percentages");
  const v = [a.name.trim(), a.ownerName ?? null, a.agreementRef ?? null, a.royaltyPct, a.marketingPct, a.minMonthly ?? 0, a.softwareFee ?? 0, a.includesAggregator ?? true, a.customerDataOwner ?? "brand", !!a.canAddLocalItems];
  const id = a.id ? (await db.query("update franchise_groups set name=$2,owner_name=$3,agreement_ref=$4,royalty_pct=$5,marketing_pct=$6,min_monthly=$7,software_fee=$8,royalty_includes_aggregator=$9,customer_data_owner=$10,can_add_local_items=$11 where id=$1 and tenant_id=$12 returning id", [a.id, ...v, s.tenantId]))[0]?.id : (await db.query("insert into franchise_groups(tenant_id,name,owner_name,agreement_ref,royalty_pct,marketing_pct,min_monthly,software_fee,royalty_includes_aggregator,customer_data_owner,can_add_local_items) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id", [s.tenantId, ...v]))[0].id;
  await audit(db, s, { action: "franchise_save", entity: "franchise_group", entityId: id, next: a });
  return { id };
}
export type BranchIn = { id?: string; code: string; name: string; address: string; state: string; gstin?: string; fssaiNo?: string; fssaiExpiry?: string; ownership: "owned" | "franchise"; franchiseGroupId?: string; taxRegime: "regular" | "composition"; gstRate?: number; region?: string; priceListId?: string; openTime?: string; closeTime?: string; upiVpa?: string; upiMerchantId?: string; cardTerminal?: string; swiggyStoreId?: string; zomatoStoreId?: string; billLangs?: string };
export async function saveBranch(db: Db, s: Session, a: BranchIn) {
  return db.tx(async (tx) => {
    perm(s, "branch", "F");
    need(a.code?.trim() && a.name?.trim() && a.address?.trim(), "Enter the branch code, name and address");
    if (a.gstin) need(GSTIN.test(a.gstin.toUpperCase()), "GSTIN format is not valid (15 characters)", "bad_gstin");
    if (a.fssaiNo) need(FSSAI.test(a.fssaiNo), "FSSAI licence must be exactly 14 digits", "bad_fssai");
    if (a.upiVpa) need(/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(a.upiVpa), "UPI ID looks wrong", "bad_upi");
    if (a.ownership === "franchise") need(a.franchiseGroupId, "A franchise branch must be linked to a franchise owner and agreement", "franchise_required");   // BR-BRN-03
    const v = [a.code.trim().toUpperCase(), a.name.trim(), a.address.trim(), a.state, a.gstin?.toUpperCase() ?? null, a.fssaiNo ?? null, a.fssaiExpiry ?? null, a.ownership, a.franchiseGroupId ?? null, a.taxRegime, a.gstRate ?? 5, a.region ?? null, a.priceListId ?? null, a.openTime ?? "06:00", a.closeTime ?? "23:00", a.upiVpa ?? null, a.upiMerchantId ?? null, a.cardTerminal ?? null, a.swiggyStoreId ?? null, a.zomatoStoreId ?? null, a.billLangs ?? null];
    let id = a.id;
    try {
      if (id) {
        const old = await q1(tx, "select * from branches where id=$1 and tenant_id=$2", [id, s.tenantId]);
        if (!old) throw notFound("Branch not found");
        need(old.status !== "closed", "A closed branch is read-only", "branch_closed");               // BR-BRN-04
        await tx.query("update branches set code=$2,name=$3,address=$4,state=$5,gstin=$6,fssai_no=$7,fssai_expiry=$8,ownership=$9,franchise_group_id=$10,tax_regime=$11,gst_rate=$12,region=$13,price_list_id=$14,open_time=$15,close_time=$16,upi_vpa=$17,upi_merchant_id=$18,card_terminal=$19,swiggy_store_id=$20,zomato_store_id=$21,bill_langs=$22 where id=$1", [id, ...v]);
      } else id = (await tx.query("insert into branches(tenant_id,code,name,address,state,gstin,fssai_no,fssai_expiry,ownership,franchise_group_id,tax_regime,gst_rate,region,price_list_id,open_time,close_time,upi_vpa,upi_merchant_id,card_terminal,swiggy_store_id,zomato_store_id,bill_langs) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) returning id", [s.tenantId, ...v]))[0].id;
    } catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("That branch code is already used", "duplicate_code"); throw e; }
    await audit(tx, s, { action: a.id ? "branch_edit" : "branch_create", branchId: id, entity: "branch", entityId: id });
    return { id };
  });
}
/** What is missing before a branch can go live (BR-BRN-01, BR-BRN-03, AC-BRN-02). */
export async function goLiveChecklist(db: Db, s: Session, branchId: string) {
  perm(s, "branch", "V", branchId);
  const b = await loadBranch(db, s, branchId);
  const counters = (await q1(db, "select count(*)::int n from counters where branch_id=$1", [branchId])).n;
  const missing: string[] = [];
  if (b.tax_regime === "regular" && !b.gstin) missing.push("GSTIN (or switch the branch to the composition scheme)");
  if (!b.fssai_no) missing.push("14 digit FSSAI licence number"); else if (!b.fssai_expiry) missing.push("FSSAI licence expiry date"); else if (new Date(b.fssai_expiry) < new Date(businessDate(new Date()))) missing.push("FSSAI licence has expired");
  if (!counters) missing.push("At least one counter");
  if (!b.price_list_id) missing.push("A price list");
  if (b.ownership === "franchise" && !b.franchise_group_id) missing.push("A linked franchise owner and agreement");
  return { ready: !missing.length, missing, status: b.status };
}
export async function goLive(db: Db, s: Session, branchId: string) {
  return db.tx(async (tx) => {
    perm(s, "branch", "F", branchId);
    const c = await goLiveChecklist(tx, s, branchId);
    if (!c.ready) throw new AppError(409, "go_live_blocked", `Go-live is blocked. Missing: ${c.missing.join("; ")}`);
    await tx.query("update branches set status='live' where id=$1", [branchId]);
    if (!(await q1(tx, "select 1 from stores where branch_id=$1", [branchId]))) { await tx.query("insert into stores(tenant_id,branch_id,name,kind) values($1,$2,'Main store','main'),($1,$2,'Kitchen','kitchen')", [s.tenantId, branchId]); }
    await audit(tx, s, { action: "branch_go_live", branchId, entity: "branch", entityId: branchId });
    return { ok: true };
  });
}
export async function closeBranch(db: Db, s: Session, branchId: string, reason: string) {
  perm(s, "branch", "F", branchId);
  need(reason?.trim().length >= 3, "Give a reason", "reason_required");
  need(!(await q1(db, "select 1 from shifts where branch_id=$1 and status='open'", [branchId])), "Close every shift first", "shifts_open");
  await db.query("update branches set status='closed' where id=$1 and tenant_id=$2", [branchId, s.tenantId]);
  await audit(db, s, { action: "branch_close", branchId, entity: "branch", entityId: branchId, reason });
  return { ok: true };
}
export async function branchSetup(db: Db, s: Session, branchId: string) {
  perm(s, "branch", "V", branchId);
  return {
    branch: await loadBranch(db, s, branchId),
    counters: await db.query("select * from counters where branch_id=$1 order by code", [branchId]),
    areas: await db.query("select a.*, (select json_agg(json_build_object('id', t.id, 'name', t.name, 'seats', t.seats, 'x', t.x, 'y', t.y) order by t.name) from dining_tables t where t.area_id=a.id) tables from floor_areas a where a.branch_id=$1 order by a.sort", [branchId]),
    devices: await devices(db, s, branchId),
    checklist: await goLiveChecklist(db, s, branchId),
  };
}
export async function saveCounter(db: Db, s: Session, a: { branchId: string; code: string; name: string; billPrefix: string }) {
  perm(s, "branch", "E", a.branchId);
  need(/^[A-Z0-9]{1,4}$/.test(a.billPrefix), "Bill prefix is 1 to 4 capital letters or digits", "bad_prefix");
  try { const id = (await db.query("insert into counters(tenant_id,branch_id,code,name,bill_prefix) values($1,$2,$3,$4,$5) returning id", [s.tenantId, a.branchId, a.code.trim().toUpperCase(), a.name.trim(), a.billPrefix]))[0].id; await audit(db, s, { action: "counter_create", branchId: a.branchId, entity: "counter", entityId: id }); return { id }; }
  catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("That counter code or bill prefix is already used in this branch", "duplicate"); throw e; }
}
export async function saveArea(db: Db, s: Session, a: { branchId: string; name: string; tables?: { name: string; seats: number }[] }) {
  return db.tx(async (tx) => {
    perm(s, "branch", "E", a.branchId);
    need(a.name?.trim(), "Name the area");
    const area = (await tx.query("insert into floor_areas(tenant_id,branch_id,name,sort) values($1,$2,$3,(select coalesce(max(sort),0)+1 from floor_areas where branch_id=$2)) returning id", [s.tenantId, a.branchId, a.name.trim()]))[0].id;
    let i = 0;
    for (const t of a.tables ?? []) { need(t.seats > 0 && t.seats <= 30, "Seats must be 1 to 30"); try { await tx.query("insert into dining_tables(tenant_id,branch_id,area_id,name,seats,x,y) values($1,$2,$3,$4,$5,$6,$7)", [s.tenantId, a.branchId, area, t.name.trim(), t.seats, (i % 4) * 120, Math.floor(i / 4) * 110]); } catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict(`Table ${t.name} already exists`, "duplicate"); throw e; } i++; }
    return { id: area };
  });
}
export async function saveTable(db: Db, s: Session, a: { branchId: string; areaId: string; name: string; seats: number; x?: number; y?: number; id?: string }) {
  perm(s, "branch", "E", a.branchId);
  need(a.name?.trim() && a.seats > 0 && a.seats <= 30, "Enter a table name and seats (1 to 30)");
  try {
    if (a.id) { const open = await q1(db, "select 1 from orders where table_id=$1 and status not in ('paid','cancelled','refunded')", [a.id]); need(!open, "This table has an open order", "table_busy"); await db.query("update dining_tables set name=$2, seats=$3, x=coalesce($4,x), y=coalesce($5,y), area_id=$6 where id=$1 and tenant_id=$7", [a.id, a.name.trim(), a.seats, a.x ?? null, a.y ?? null, a.areaId, s.tenantId]); return { id: a.id }; }
    return { id: (await db.query("insert into dining_tables(tenant_id,branch_id,area_id,name,seats,x,y) values($1,$2,$3,$4,$5,$6,$7) returning id", [s.tenantId, a.branchId, a.areaId, a.name.trim(), a.seats, a.x ?? 0, a.y ?? 0]))[0].id };
  } catch (e: any) { if (/duplicate key/.test(e.message)) throw conflict("A table with this name exists in the branch", "duplicate"); throw e; }
}
/** New branch wizard: copy settings, price list, counters, floor and devices (stations) from a similar branch (AC-BRN-01). */
export async function copyBranch(db: Db, s: Session, a: { fromBranchId: string; code: string; name: string; address: string; state?: string }) {
  return db.tx(async (tx) => {
    perm(s, "branch", "F");
    const src = await loadBranch(tx, s, a.fromBranchId);
    const nb = (await tx.query("insert into branches(tenant_id,code,name,address,state,region,ownership,franchise_group_id,tax_regime,gst_rate,price_list_id,open_time,close_time,bill_langs,copied_from) values($1,$2,$3,$4,$5,$6,'owned',null,$7,$8,$9,$10,$11,$12,$13) returning id", [s.tenantId, a.code.trim().toUpperCase(), a.name.trim(), a.address.trim(), a.state ?? src.state, src.region, src.tax_regime, src.gst_rate, src.price_list_id, src.open_time, src.close_time, src.bill_langs, src.id]))[0].id;
    for (const c of await tx.query("select * from counters where branch_id=$1", [src.id])) await tx.query("insert into counters(tenant_id,branch_id,code,name,bill_prefix) values($1,$2,$3,$4,$5)", [s.tenantId, nb, c.code, c.name, c.bill_prefix + a.code.trim().toUpperCase().slice(-1)]);
    for (const ar of await tx.query("select * from floor_areas where branch_id=$1", [src.id])) {
      const na = (await tx.query("insert into floor_areas(tenant_id,branch_id,name,sort) values($1,$2,$3,$4) returning id", [s.tenantId, nb, ar.name, ar.sort]))[0].id;
      await tx.query("insert into dining_tables(tenant_id,branch_id,area_id,name,seats,x,y) select tenant_id,$2,$3,name,seats,x,y from dining_tables where area_id=$1", [ar.id, nb, na]);
    }
    await tx.query("insert into stores(tenant_id,branch_id,name,kind) select tenant_id,$2,name,kind from stores where branch_id=$1 and kind in ('main','kitchen')", [src.id, nb]);
    await tx.query("insert into delivery_zones(tenant_id,branch_id,name,charge,max_km) select tenant_id,$2,name,charge,max_km from delivery_zones where branch_id=$1", [src.id, nb]);
    for (const p of ["swiggy", "zomato"]) await tx.query("insert into platform_status(tenant_id,branch_id,platform) values($1,$2,$3)", [s.tenantId, nb, p]);
    await audit(tx, s, { action: "branch_copy", branchId: nb, entity: "branch", entityId: nb, next: { from: src.code } });
    if (!s.branchIds.includes(nb)) s.branchIds = [...s.branchIds, nb];     // the session was loaded before this branch existed
    return { id: nb, checklist: await goLiveChecklist(tx, s, nb) };
  });
}
/** FSSAI and other licence expiries alert 60 days ahead (BR-BRN-02, AC-BRN-03). Called whenever the dashboard loads. */
export async function licenceAlerts(db: Db, tenantId: string) {
  const rows = await db.query("select id, name, fssai_expiry from branches where tenant_id=$1 and status='live' and fssai_expiry is not null and fssai_expiry <= current_date + 60", [tenantId]);
  for (const b of rows) {
    const days = Math.floor((new Date(b.fssai_expiry).getTime() - Date.now()) / 86400000);
    await raise(db, tenantId, b.id, "licence_expiry", days < 0 ? `FSSAI licence of ${b.name} has expired` : `FSSAI licence of ${b.name} expires in ${days} days`, `fssai-${b.id}-${String(b.fssai_expiry).slice(0, 10)}`, days < 15 ? "high" : "warn");
  }
  const v = await db.query("select id, name, fssai_expiry from vendors where tenant_id=$1 and active and fssai_expiry is not null and fssai_expiry <= current_date + 60", [tenantId]);
  for (const x of v) await raise(db, tenantId, null, "licence_expiry", `FSSAI licence of vendor ${x.name} expires soon`, `vfssai-${x.id}-${String(x.fssai_expiry).slice(0, 10)}`);
  // a renewed licence has a new expiry date and so a new ref; close the alerts that no longer apply
  const live = [...rows.map((b: any) => `fssai-${b.id}-${String(b.fssai_expiry).slice(0, 10)}`), ...v.map((x: any) => `vfssai-${x.id}-${String(x.fssai_expiry).slice(0, 10)}`)];
  await db.query("update alerts set ack_at=now() where tenant_id=$1 and kind='licence_expiry' and ack_at is null and ref <> all($2::text[])", [tenantId, live]);
  return rows.length;
}

// ---------------------------------------------------------------- settings
const SETTING_FIELDS: Record<string, string> = {
  app_name: "text", logo_url: "text", primary_color: "color", accent_color: "color", bill_header: "text", bill_footer: "text", prices_tax_inclusive: "bool", rounding: "enum:none,rupee",
  service_charge_on: "bool", service_charge_pct: "pct", packing_default: "num", negative_stock_allowed: "bool", cash_diff_limit: "num", discount_limit_default: "pct", reserve_block_size: "int", sync_interval_s: "int",
  loyalty_earn_pct: "pct", loyalty_point_value: "num", loyalty_expiry_days: "int", points_same_bill: "bool", fy_start_month: "month", default_lang: "enum:en,ta,hi", bill_langs: "enum:en,en+ta,en+hi",
  yield_variance_pct: "pct", po_receipt_tolerance_pct: "pct", reserve_hold_min: "int", seat_wise_ordering: "bool", e_invoice_enabled: "bool",
};
function checkSetting(k: string, v: any) {
  const t = SETTING_FIELDS[k];
  if (!t) throw bad(`${k} is not a setting`, "bad_setting");
  if (t === "text") need(typeof v === "string" && v.length <= 200, `${k} is too long`);
  else if (t === "color") need(/^#[0-9A-Fa-f]{6}$/.test(v), "Colour must look like #02553B", "bad_color");
  else if (t === "bool") need(typeof v === "boolean", `${k} must be on or off`);
  else if (t === "pct") need(typeof v === "number" && v >= 0 && v <= 100, `${k} must be between 0 and 100`);
  else if (t === "num") need(typeof v === "number" && v >= 0 && v < 1e7, `${k} must be zero or more`);
  else if (t === "int") need(Number.isInteger(v) && v >= 1 && v <= 100000, `${k} must be a whole number`);
  else if (t === "month") need(Number.isInteger(v) && v >= 1 && v <= 12, "Month is 1 to 12");
  else if (t.startsWith("enum:")) need(t.slice(5).split(",").includes(v), `${k} has an unknown value`);
}
export async function getSettings(db: Db, s: Session) {
  perm(s, "settings", "V");
  const t = await loadTenant(db, s.tenantId);
  const integ = await db.query("select id, kind, name, secret_hint, active from integrations where tenant_id=$1 order by kind, name", [s.tenantId]);
  const tpl = await db.query("select * from message_templates where tenant_id=$1 order by kind", [s.tenantId]);
  const { id, slug, created_at, status, plan, support_access_until, ...rest } = t;
  return { settings: rest, slug, plan, supportAccessUntil: support_access_until, integrations: integ, templates: tpl, changes: await auditLog(db, s, { action: "setting_change", limit: 40 }) };
}
/** Every change keeps old value, new value, user and time (BR-SET-01, AC-SET-03). */
export async function saveSettings(db: Db, s: Session, patch: Record<string, any>) {
  return db.tx(async (tx) => {
    perm(s, "settings", "F");
    const keys = Object.keys(patch);
    need(keys.length, "Nothing to change");
    const t = await loadTenant(tx, s.tenantId);
    for (const k of keys) {
      checkSetting(k, patch[k]);
      if (t[k] === patch[k]) continue;
      await tx.query(`update tenants set ${k}=$2 where id=$1`, [s.tenantId, patch[k]]);
      await audit(tx, s, { action: "setting_change", entity: "tenant", entityId: k, old: { [k]: t[k] }, next: { [k]: patch[k] } });
    }
    return { ok: true };
  });
}
/** Integration keys are stored encrypted and never shown in full after saving (BR-SET-03). */
export async function saveIntegration(db: Db, s: Session, a: { kind: "payment" | "aggregator" | "accounting" | "sms" | "whatsapp"; name: string; secret: string }) {
  perm(s, "settings", "F");
  need(a.name?.trim() && a.secret?.length >= 6, "Enter a name and a key of at least 6 characters");
  await db.query("insert into integrations(tenant_id,kind,name,secret_enc,secret_hint) values($1,$2,$3,$4,$5) on conflict (tenant_id,kind,name) do update set secret_enc=$4, secret_hint=$5, active=true", [s.tenantId, a.kind, a.name.trim(), encrypt(a.secret), maskKey(a.secret)]);
  await audit(db, s, { action: "setting_change", entity: "integration", entityId: `${a.kind}:${a.name}`, new: undefined as any, next: { key: maskKey(a.secret) } } as any);
  return { hint: maskKey(a.secret) };
}
export async function saveTemplate(db: Db, s: Session, a: { kind: string; channel: "sms" | "whatsapp" | "email"; body: string }) {
  perm(s, "settings", "F");
  need(a.body?.trim() && a.body.length <= 600, "Message body is required (600 characters at most)");
  await db.query("insert into message_templates(tenant_id,kind,channel,body) values($1,$2,$3,$4) on conflict (tenant_id,kind,channel) do update set body=$4", [s.tenantId, a.kind, a.channel, a.body]);
  await audit(db, s, { action: "setting_change", entity: "template", entityId: `${a.kind}:${a.channel}`, next: { body: a.body } });
  return { ok: true };
}
/** Whole-tenant data export for backup download (Module 18). Excludes secrets and PIN hashes. */
export async function exportTenant(db: Db, s: Session) {
  perm(s, "settings", "F");
  const tables = ["branches", "menu_categories", "menu_items", "price_lists", "price_list_entries", "materials", "recipes", "recipe_lines", "customers", "orders", "order_items", "payments", "refunds", "shifts", "cash_movements", "stock_moves", "vendors", "purchase_orders", "expenses"];
  const out: Record<string, any[]> = {};
  for (const t of tables) {
    const cols = t === "recipe_lines" ? "x.*" : "x.*";
    out[t] = t === "recipe_lines" ? await db.query("select x.* from recipe_lines x join recipes r on r.id=x.recipe_id where r.tenant_id=$1", [s.tenantId]) : await db.query(`select ${cols} from ${t} x where x.tenant_id=$1`, [s.tenantId]);
  }
  await audit(db, s, { action: "data_export", entity: "tenant", entityId: s.tenantId });
  return { exportedAt: new Date().toISOString(), tenant: s.tenantId, tables: out };
}
export async function brand(db: Db, tenantId: string) {
  return q1(db, "select app_name, logo_url, primary_color, accent_color, bill_header, bill_footer, default_lang, bill_langs from tenants where id=$1", [tenantId]);
}
export async function setMyLanguage(db: Db, s: Session, lang: "en" | "ta" | "hi") {
  need(["en", "ta", "hi"].includes(lang), "Unknown language");
  await db.query("update users set lang=$2 where id=$1", [s.userId, lang]);
  return { ok: true };
}

// ---------------------------------------------------------------- platform (tenants)
export async function platformTenants(db: Db, s: Session) {
  need(s.platform, "Platform admins only", "forbidden");
  return db.query("select t.id, t.slug, t.name, t.app_name, t.plan, t.status, t.support_access_until, (select count(*)::int from branches b where b.tenant_id=t.id) branches, (select count(*)::int from users u where u.tenant_id=t.id) users from tenants t where t.slug <> 'platform' order by t.name");
}
export async function createTenant(db: Db, s: Session, a: { slug: string; name: string; appName?: string; ownerName: string; ownerEmail: string; ownerCode?: string; ownerPassword: string; plan?: string }) {
  return db.tx(async (tx) => {
    need(s.platform, "Platform admins only", "forbidden");
    need(/^[a-z0-9]{3,20}$/.test(a.slug), "Workspace code is 3 to 20 lowercase letters or digits", "bad_slug");
    need(a.ownerPassword.length >= 10 && /\d/.test(a.ownerPassword), "Owner password needs 10 or more characters with a digit", "weak_password");
    need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.ownerEmail), "Enter a valid owner email", "bad_email");
    if (await q1(tx, "select 1 from tenants where slug=$1", [a.slug])) throw conflict("That workspace code is taken", "duplicate_slug");
    const t = (await tx.query("insert into tenants(slug,name,app_name,plan) values($1,$2,$3,$4) returning id", [a.slug, a.name.trim(), (a.appName ?? a.name).trim(), a.plan ?? "standard"]))[0].id;
    let headRole = "";
    for (const [key, perms] of Object.entries(DEFAULT_MATRIX)) {
      if (key === "platform_admin") continue;
      const m = ROLE_META[key];
      const id = (await tx.query("insert into roles(tenant_id,key,name,level,discount_limit_pct,refund_limit,cash_diff_limit,can_approve,permissions) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id", [t, key, m.name, m.level, m.disc, m.refund, m.cash, m.approve, JSON.stringify(perms)]))[0].id;
      if (key === "head_office") headRole = id;
    }
    const u = (await tx.query("insert into users(tenant_id,staff_code,name,email,password_hash,two_step,totp_secret) values($1,$2,$3,$4,$5,true,$6) returning id", [t, a.ownerCode ?? "OWN1", a.ownerName, a.ownerEmail, hashSecret(a.ownerPassword), newTotpSecret()]))[0].id;
    await tx.query("insert into user_roles(tenant_id,user_id,role_id) values($1,$2,$3)", [t, u, headRole]);
    await audit(tx, s, { action: "tenant_create", entity: "tenant", entityId: t, next: { slug: a.slug } });
    return { id: t };
  });
}
/** Platform support may open a tenant only while the tenant has granted access, and every look is logged (BR-USR-03). */
export async function supportCheck(db: Db, s: Session, tenantId: string) {
  need(s.platform, "Platform admins only", "forbidden");
  const t = await q1(db, "select support_access_until from tenants where id=$1", [tenantId]);
  need(t?.support_access_until && new Date(t.support_access_until) > new Date(), "This tenant has not granted support access", "no_support_access");
  await audit(db, s, { action: "support_access_used", entity: "tenant", entityId: tenantId });
  return { ok: true, until: t.support_access_until };
}
export { verifySecret };
