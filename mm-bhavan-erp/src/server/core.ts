// Identity, permissions, scope and audit. Everything that touches data goes through these.
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from "node:crypto";
import type { Db } from "./db.ts";

export class AppError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
export const bad = (m: string, code = "invalid") => new AppError(400, code, m);
export const denied = (m = "You do not have access to this", code = "forbidden") => new AppError(403, code, m);
export const notFound = (m = "Not found") => new AppError(404, "not_found", m);
export const conflict = (m: string, code = "conflict") => new AppError(409, code, m);

// ---- Permission matrix (Module 16, default permissions) -------------------------------------------------
export const MODULES = ["dashboard","pos","floor","orders","collections","delivery","customers","shift","kds","menu","inventory","purchase","production","finance","mis","users","branch","settings","cook"] as const;
export type Module = (typeof MODULES)[number];
export type Level = "" | "V" | "E" | "A" | "F";
export const RANK: Record<Level, number> = { "": 0, V: 1, E: 2, A: 3, F: 4 };
const row = (s: string): Record<Module, Level> => Object.fromEntries(MODULES.map((m, i) => [m, (s.split(",")[i] ?? "").trim() as Level])) as any;
//                                       dash pos floor ord coll dlv cust shift kds menu inv pur prod fin mis users branch settings cook
// kds = watch and supervise the kitchen screen (urgent, bring back). cook = start and finish dishes. Floor or billing staff may call and serve.
export const DEFAULT_MATRIX: Record<string, Record<Module, Level>> = {
  platform_admin:      row("V,,,,,,,,,,,,,,,F,F,F"),
  head_office:         row("F,F,F,F,F,F,F,F,F,F,F,F,F,F,F,F,F,F,F"),
  franchise_owner:     row("V,V,V,V,V,V,V,V,V,V,V,A,V,V,V,E,V,V"),
  branch_manager:      row("V,A,A,A,A,A,E,A,E,E,A,A,V,,V,V,V,"),
  cashier:             row(",E,E,E,E,E,E,E,V,,,,,,,,,"),
  captain:             row(",E,E,E,,,V,,V,,,,,,,,,"),
  kitchen:             row(",,,V,,V,,,E,V,V,,E,,,,,,E"),
  storekeeper:         row(",,,,,,,,,V,E,E,E,,V,,,"),
  purchase_officer:    row(",,,,,,,,,V,V,E,,,V,,,"),
  production_supervisor: row(",,,,,,,,,V,V,,E,,V,,,"),
  accountant:          row("V,V,,V,F,V,V,V,,V,V,E,V,F,V,,,"),
  delivery_rider:      row(",,,V,,E,,,,,,,,,,,,"),
  auditor:             row("V,V,V,V,V,V,V,V,V,V,V,V,V,V,V,V,V,V,V"),
};
export const ROLE_META: Record<string, { name: string; level: "platform" | "tenant" | "franchise" | "branch"; disc: number; refund: number; cash: number; approve: boolean }> = {
  platform_admin: { name: "Platform admin", level: "platform", disc: 0, refund: 0, cash: 0, approve: false },
  head_office: { name: "Head office admin", level: "tenant", disc: 100, refund: 100000, cash: 5000, approve: true },
  franchise_owner: { name: "Franchise owner", level: "franchise", disc: 30, refund: 20000, cash: 1000, approve: true },
  branch_manager: { name: "Branch manager", level: "branch", disc: 25, refund: 5000, cash: 500, approve: true },
  cashier: { name: "Cashier", level: "branch", disc: 10, refund: 0, cash: 0, approve: false },
  captain: { name: "Captain", level: "branch", disc: 5, refund: 0, cash: 0, approve: false },
  kitchen: { name: "Kitchen staff", level: "branch", disc: 0, refund: 0, cash: 0, approve: false },
  storekeeper: { name: "Storekeeper", level: "branch", disc: 0, refund: 0, cash: 0, approve: false },
  purchase_officer: { name: "Purchase officer", level: "tenant", disc: 0, refund: 0, cash: 0, approve: false },
  production_supervisor: { name: "Production supervisor", level: "branch", disc: 0, refund: 0, cash: 0, approve: false },
  accountant: { name: "Accountant", level: "tenant", disc: 0, refund: 0, cash: 0, approve: false },
  delivery_rider: { name: "Delivery rider", level: "branch", disc: 0, refund: 0, cash: 0, approve: false },
  auditor: { name: "Auditor", level: "tenant", disc: 0, refund: 0, cash: 0, approve: false },
};

// ---- Secrets -------------------------------------------------------------------------------------------
export function hashSecret(s: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(s, salt, 32).toString("hex")}`;
}
export function verifySecret(s: string, stored: string | null) {
  if (!stored) return false;
  const [salt, h] = stored.split(":");
  const x = scryptSync(s, Buffer.from(salt, "hex"), 32);
  const y = Buffer.from(h, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}
const secret = () => {
  const s = process.env.AUTH_SECRET;
  if (s) return s;
  if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET must be set in production");
  return "dev-only-secret-change-me";
};
export function signToken(payload: object, ttlSecs: number) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSecs })).toString("base64url");
  return `${body}.${createHmac("sha256", secret()).update(body).digest("base64url")}`;
}
export function readToken<T = any>(tok: string | undefined | null): T | null {
  if (!tok) return null;
  const [body, sig] = tok.split(".");
  if (!body || !sig) return null;
  const ok = createHmac("sha256", secret()).update(body).digest("base64url");
  if (ok.length !== sig.length || !timingSafeEqual(Buffer.from(ok), Buffer.from(sig))) return null;
  const p = JSON.parse(Buffer.from(body, "base64url").toString());
  return p.exp > Date.now() / 1000 ? p : null;
}
// AES-256-GCM for integration keys (BR-SET-03)
import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
const key = () => createHash("sha256").update(process.env.DATA_KEY ?? secret()).digest();
export function encrypt(plain: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
export function decrypt(s: string) {
  const [iv, tag, enc] = s.split(".").map((x) => Buffer.from(x, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
export const maskKey = (s: string) => (s.length <= 4 ? "****" : `${"*".repeat(Math.max(s.length - 4, 4))}${s.slice(-4)}`);

// ---- TOTP (two-step sign-in for admins) -----------------------------------------------------------------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const newTotpSecret = () => Array.from(randomBytes(16), (b) => B32[b % 32]).join("");
function b32dec(s: string) { let bits = ""; for (const ch of s) bits += B32.indexOf(ch).toString(2).padStart(5, "0"); const out: number[] = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
export function totp(secretB32: string, at = Date.now()) {
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac("sha1", b32dec(secretB32)).update(ctr).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1000000)).padStart(6, "0");
}
export const totpOk = (secretB32: string, code: string) => [-30000, 0, 30000].some((d) => totp(secretB32, Date.now() + d) === code);

// ---- Session & scope -----------------------------------------------------------------------------------
export type RoleGrant = {
  key: string; name: string; perms: Record<string, Level>; cover: "all" | string[];
  discountLimit: number; refundLimit: number; cashDiffLimit: number; canApprove: boolean; franchiseGroupId: string | null; branchId: string | null;
};
export type Session = {
  sid: string; userId: string; tenantId: string; name: string; staffCode: string; lang: string; deviceId: string | null; deviceBranchId: string | null;
  roles: RoleGrant[]; branchIds: string[]; platform: boolean;
};
export async function loadSession(db: Db, token: string | undefined): Promise<Session | null> {
  const t = readToken<{ sid: string }>(token);
  if (!t) return null;
  const s = (await db.query("select s.id, s.user_id, s.device_id, s.revoked, s.expires_at, u.tenant_id, u.name, u.staff_code, u.lang, u.active, d.branch_id as dbranch from sessions s join users u on u.id=s.user_id left join devices d on d.id=s.device_id where s.id=$1", [t.sid]))[0];
  if (!s || s.revoked || !s.active || new Date(s.expires_at) < new Date()) return null;
  const grants = await db.query(
    "select r.key, r.name, r.permissions, r.discount_limit_pct, r.refund_limit, r.cash_diff_limit, r.can_approve, ur.franchise_group_id, ur.branch_id, r.level from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=$1", [s.user_id]);
  const branches = s.tenant_id ? await db.query("select id, franchise_group_id, status from branches where tenant_id=$1", [s.tenant_id]) : [];
  const roles: RoleGrant[] = grants.map((g) => {
    const cover: "all" | string[] = g.level === "tenant" || g.level === "platform" ? "all"
      : g.level === "franchise" ? branches.filter((b) => b.franchise_group_id === g.franchise_group_id).map((b) => b.id)
      : [g.branch_id].filter(Boolean);
    return { key: g.key, name: g.name, perms: g.permissions, cover, discountLimit: g.discount_limit_pct, refundLimit: g.refund_limit, cashDiffLimit: g.cash_diff_limit, canApprove: g.can_approve, franchiseGroupId: g.franchise_group_id, branchId: g.branch_id };
  });
  const all = roles.some((r) => r.cover === "all");
  const branchIds = all ? branches.map((b) => b.id) : [...new Set(roles.flatMap((r) => r.cover as string[]))];
  return { sid: s.id, userId: s.user_id, tenantId: s.tenant_id, name: s.name, staffCode: s.staff_code, lang: s.lang, deviceId: s.device_id, deviceBranchId: s.dbranch, roles, branchIds, platform: roles.some((r) => r.key === "platform_admin") };
}
const covers = (r: RoleGrant, branch?: string) => !branch || r.cover === "all" || r.cover.includes(branch);
export function levelFor(s: Session, m: Module, branch?: string): Level {
  let best: Level = "";
  for (const r of s.roles) if (covers(r, branch) && RANK[(r.perms[m] ?? "") as Level] > RANK[best]) best = (r.perms[m] ?? "") as Level;
  return best;
}
export function require(s: Session, m: Module, min: Level = "V", branch?: string) {
  if (branch && !s.branchIds.includes(branch)) throw denied("That branch is outside your access", "scope");
  if (RANK[levelFor(s, m, branch)] < RANK[min]) throw denied(`Your role cannot ${min === "V" ? "view" : "change"} ${m.replace("kds", "Kitchen Display")} here`);
}
/** Repository guard: a branch must be inside the caller's scope (BR-ROLE-03, BR-MIS-01). */
export function assertBranch(s: Session, branchId: string) {
  if (!s.branchIds.includes(branchId)) throw denied("That branch is outside your access", "scope");
}
export function scopeBranches(s: Session, requested?: string | null): string[] {
  if (requested) { assertBranch(s, requested); return [requested]; }
  return s.branchIds;
}
export const maxDiscountLimit = (s: Session) => Math.max(0, ...s.roles.map((r) => r.discountLimit));
export const cashDiffLimitFor = (s: Session) => Math.max(0, ...s.roles.map((r) => r.cashDiffLimit));

// ---- Audit & approvals ---------------------------------------------------------------------------------
export async function audit(db: Db, s: Pick<Session, "tenantId" | "userId" | "deviceId">, a: {
  action: string; branchId?: string | null; entity?: string; entityId?: string; reason?: string | null; approverId?: string | null; old?: any; next?: any;
}) {
  await db.query("insert into audit_logs(tenant_id,branch_id,user_id,approver_id,device_id,action,entity,entity_id,reason,old_value,new_value) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [s.tenantId, a.branchId ?? null, s.userId, a.approverId ?? null, s.deviceId, a.action, a.entity ?? null, a.entityId ?? null, a.reason ?? null, a.old ? JSON.stringify(a.old) : null, a.next ? JSON.stringify(a.next) : null]);
}

export type ApprovalNeed = { kind: "void" | "refund" | "discount" | "price_change" | "shift_reopen" | "stock_adjust" | "cash_diff" | "post_kot_cancel" | "step_back" | "excess_receipt" | "invoice_variance" | "settings"; amount?: number; pct?: number };
/**
 * Second-person approval (BR-ROLE-01, BR-USR-01). The approver is another user with approving rights over the branch,
 * identified by PIN. A user can never approve their own action. Returns the approver id.
 */
export async function requireApproval(db: Db, s: Session, branchId: string, need: ApprovalNeed, pin: string | undefined | null, reason?: string | null): Promise<string> {
  if (!pin) throw new AppError(409, "approval_required", "Manager approval is needed. Ask a manager to enter their PIN.");
  if (!reason || reason.trim().length < 3) throw bad("A reason is needed for this action", "reason_required");
  const cands = await db.query("select u.id, u.pin_hash, u.name, r.discount_limit_pct, r.refund_limit, r.cash_diff_limit, r.can_approve, r.level, ur.branch_id, ur.franchise_group_id, b.franchise_group_id as bfg from users u join user_roles ur on ur.user_id=u.id join roles r on r.id=ur.role_id join branches b on b.id=$2 where u.tenant_id=$1 and u.active and r.can_approve and u.pin_hash is not null", [s.tenantId, branchId]);
  for (const c of cands) {
    const inScope = c.level === "tenant" || (c.level === "franchise" && c.franchise_group_id === c.bfg) || (c.level === "branch" && c.branch_id === branchId);
    if (!inScope || !verifySecret(pin, c.pin_hash)) continue;
    if (c.id === s.userId) throw denied("You cannot approve your own action. Ask another manager.", "self_approval");
    if (need.pct != null && need.pct > c.discount_limit_pct) throw denied(`That discount is above ${c.name}'s limit of ${c.discount_limit_pct}%`, "limit");
    if (need.kind === "refund" && need.amount != null && need.amount > c.refund_limit) throw denied(`That refund is above ${c.name}'s limit`, "limit");
    if (need.kind === "cash_diff" && need.amount != null && Math.abs(need.amount) > c.cash_diff_limit) throw denied(`That difference is above ${c.name}'s limit`, "limit");
    return c.id as string;
  }
  throw denied("That PIN is not a valid manager PIN for this branch", "bad_approval_pin");
}

// ---- Sign-in -------------------------------------------------------------------------------------------
async function openSession(db: Db, userId: string, deviceId: string | null) {
  const id = (await db.query("insert into sessions(user_id,device_id,expires_at) values($1,$2, now() + interval '12 hours') returning id", [userId, deviceId]))[0].id;
  return { sid: id as string, token: signToken({ sid: id }, 12 * 3600) };
}
const MAX_FAILS = 5;
async function failed(db: Db, u: any) {
  const n = u.failed_pins + 1;
  await db.query("update users set failed_pins=$2::int, locked_until = case when $2::int >= $3::int then now() + interval '15 minutes' else null end where id=$1", [u.id, n, MAX_FAILS]);
}
async function findUser(db: Db, workspace: string, who: string) {
  const t = (await db.query("select id,status from tenants where slug=$1", [workspace.trim().toLowerCase()]))[0];
  if (!t || t.status !== "active") throw denied("Workspace not found", "bad_login");
  const u = (await db.query("select * from users where tenant_id=$1 and (lower(staff_code)=lower($2) or lower(email)=lower($2))", [t.id, who.trim()]))[0];
  return { t, u };
}
const BAD = "That code or secret is not right";
export async function signInPin(db: Db, a: { workspace: string; staffCode: string; pin: string; deviceToken?: string | null }) {
  if (!/^\d{4,6}$/.test(a.pin)) throw bad("A PIN is 4 to 6 digits", "bad_pin");
  const { u } = await findUser(db, a.workspace, a.staffCode);
  if (!u || !u.active) throw denied(BAD, "bad_login");
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw denied("Too many wrong PINs. Try again in 15 minutes or ask a manager.", "locked");
  // unknown devices cannot sign in (Module 16)
  let deviceId: string | null = null;
  const dv = readToken<{ d: string }>(a.deviceToken);
  if (dv) { const d = (await db.query("select id from devices where id=$1 and tenant_id=$2 and active", [dv.d, u.tenant_id]))[0]; deviceId = d?.id ?? null; }
  if (!deviceId && process.env.ERP_ENFORCE_DEVICE === "1") throw denied("This device is not registered to a branch. Ask your manager to register it.", "unknown_device");
  if (!verifySecret(a.pin, u.pin_hash)) { await failed(db, u); await audit(db, { tenantId: u.tenant_id, userId: u.id, deviceId }, { action: "login_failed", entity: "user", entityId: u.id }); throw denied(BAD, "bad_login"); }
  await db.query("update users set failed_pins=0, locked_until=null where id=$1", [u.id]);
  const ses = await openSession(db, u.id, deviceId);
  await audit(db, { tenantId: u.tenant_id, userId: u.id, deviceId }, { action: "login", entity: "user", entityId: u.id });
  return ses;
}
export async function signInPassword(db: Db, a: { workspace: string; who: string; password: string; code?: string }) {
  const { u } = await findUser(db, a.workspace, a.who);
  if (!u || !u.active) throw denied(BAD, "bad_login");
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw denied("Too many attempts. Try again in 15 minutes.", "locked");
  if (!verifySecret(a.password, u.password_hash)) { await failed(db, u); throw denied(BAD, "bad_login"); }
  if (u.two_step) {
    if (!a.code) throw new AppError(401, "otp_required", "Enter the 6 digit code from your authenticator app");
    if (!u.totp_secret || !totpOk(u.totp_secret, a.code)) { await failed(db, u); throw denied("That code is not right", "bad_otp"); }
  }
  await db.query("update users set failed_pins=0, locked_until=null where id=$1", [u.id]);
  const ses = await openSession(db, u.id, null);
  await audit(db, { tenantId: u.tenant_id, userId: u.id, deviceId: null }, { action: "login", entity: "user", entityId: u.id });
  return ses;
}
export async function signOut(db: Db, s: Session) { await db.query("update sessions set revoked=true where id=$1", [s.sid]); }

/** True when another user in the tenant already has this PIN. PINs are personal, so each maps to one user (BR-USR-02). */
export async function verifyPinUnique(db: Db, tenantId: string, pin: string, exceptUserId?: string) {
  const rows = await db.query("select id, pin_hash from users where tenant_id=$1 and pin_hash is not null and ($2::uuid is null or id<>$2)", [tenantId, exceptUserId ?? null]);
  return rows.some((r) => verifySecret(pin, r.pin_hash));
}
