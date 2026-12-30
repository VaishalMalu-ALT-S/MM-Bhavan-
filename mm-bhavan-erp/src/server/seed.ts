// Seed data: a Tamil Nadu outlet near the Murugan temple, a franchise branch, and a separate outside restaurant
// (to prove tenant isolation and white-label). Development credentials below are for local use only.
// Run: npm run seed   (idempotent: does nothing when the MM Bhavan workspace already exists)
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./db.ts";
import { DEFAULT_MATRIX, ROLE_META, hashSecret, newTotpSecret } from "./core.ts";

export const SEED_LOGINS = {
  workspace: "mmbhavan",
  pin: { BM1: "2468", C1: "1357", C2: "8024", CP1: "3690", K1: "5791", S1: "4680", RD1: "9135", FO1: "7246" },
  password: { HO1: "MMBhavan@2026", ACC1: "MMBhavan@2026", PUR1: "MMBhavan@2026", AUD1: "MMBhavan@2026", FO1: "MMBhavan@2026" },
  outside: { workspace: "spiceroute", owner: "OWN1", password: "SpiceRoute@2026", pin: "2580" },
  platform: { workspace: "platform", staffCode: "PA1", password: "Platform@2026" },
};

async function ins(db: Db, table: string, o: Record<string, any>) {
  const keys = Object.keys(o);
  const r = await db.query(`insert into ${table}(${keys.join(",")}) values(${keys.map((_, i) => "$" + (i + 1)).join(",")}) returning id`,
    keys.map((k) => (o[k] !== null && typeof o[k] === "object" && !Array.isArray(o[k]) ? JSON.stringify(o[k]) : o[k])));
  return r[0]?.id as string;
}

async function roles(db: Db, tenantId: string) {
  const out: Record<string, string> = {};
  for (const [key, perms] of Object.entries(DEFAULT_MATRIX)) {
    const m = ROLE_META[key];
    out[key] = await ins(db, "roles", { tenant_id: tenantId, key, name: m.name, level: m.level, discount_limit_pct: m.disc, refund_limit: m.refund, cash_diff_limit: m.cash, can_approve: m.approve, permissions: perms });
  }
  return out;
}

/** First run on an empty production database: creates only the platform admin, with a password the operator supplies. No sample data. */
export async function bootstrapPlatform(db: Db, password: string) {
  if (password.length < 12 || !/\d/.test(password) || !/[A-Za-z]/.test(password)) throw new Error("Use a password of 12 or more characters with letters and digits");
  if ((await db.query("select 1 from tenants where slug='platform'")).length) return { skipped: true, reason: "The platform workspace already exists" };
  const plat = await ins(db, "tenants", { slug: "platform", name: "Platform", app_name: "Platform console" });
  const r = await roles(db, plat);
  const pa = await ins(db, "users", { tenant_id: plat, staff_code: "PA1", name: "Platform admin", email: "admin@platform.local", password_hash: hashSecret(password), two_step: false });
  await ins(db, "user_roles", { tenant_id: plat, user_id: pa, role_id: r.platform_admin });
  return { created: true, workspace: "platform", staffCode: "PA1" };
}

const dishPhoto = (code: string) => { for (const e of ["jpg", "png"]) if (existsSync(join(process.cwd(), "public", "dishes", `${code}.${e}`))) return `/dishes/${code}.${e}`; return null; };
export async function seed(db: Db) {
  if ((await db.query("select 1 from tenants where slug=$1", [SEED_LOGINS.workspace])).length) return { skipped: true };

  // ---- platform ----
  const plat = await ins(db, "tenants", { slug: "platform", name: "Platform", app_name: "Platform console" });
  const platRoles = await roles(db, plat);
  const pa = await ins(db, "users", { tenant_id: plat, staff_code: "PA1", name: "Platform support", email: "support@platform.local", password_hash: hashSecret(SEED_LOGINS.platform.password), two_step: false });
  await ins(db, "user_roles", { tenant_id: plat, user_id: pa, role_id: platRoles.platform_admin });

  // ---- MM Bhavan tenant ----
  const T = await ins(db, "tenants", {
    slug: "mmbhavan", name: "MM Bhavan", app_name: "MM Bhavan", logo_url: "/brand/logo.png", bill_header: "Pure vegetarian. Since 1987.", bill_footer: "Thank you. Please visit again.",
    prices_tax_inclusive: false, service_charge_on: false, cash_diff_limit: 100, discount_limit_default: 10, reserve_block_size: 200, bill_langs: "en+ta", yield_variance_pct: 5,
  });
  const R = await roles(db, T);

  const fgMadurai = await ins(db, "franchise_groups", { tenant_id: T, name: "Madurai Foods LLP", owner_name: "S. Karthikeyan", agreement_ref: "FR/2026/001", royalty_pct: 5, marketing_pct: 1, min_monthly: 8000, software_fee: 2000, can_add_local_items: true });
  const pl = await ins(db, "price_lists", { tenant_id: T, name: "Tamil Nadu standard", region: "Tamil Nadu" });
  const plApp = await ins(db, "price_lists", { tenant_id: T, name: "Aggregator (Swiggy and Zomato)", region: "Tamil Nadu", channel: "aggregator" });

  const B1 = await ins(db, "branches", { tenant_id: T, code: "TN01", name: "MM Bhavan, Murugan Temple", address: "12, Temple Road, Thiruchendur, Tamil Nadu 628215", state: "Tamil Nadu", region: "Tamil Nadu", gstin: "33AAFCM1234A1Z5", fssai_no: "12426001000123", fssai_expiry: "2027-02-10", ownership: "owned", tax_regime: "regular", price_list_id: pl, status: "live", upi_vpa: "mmbhavan@okaxis", swiggy_store_id: "SW-44120", zomato_store_id: "ZM-90311" });
  const B2 = await ins(db, "branches", { tenant_id: T, code: "TN02", name: "MM Bhavan, Madurai", address: "4, West Masi Street, Madurai, Tamil Nadu 625001", state: "Tamil Nadu", region: "Tamil Nadu", gstin: "33AAFCM1234A2Z4", fssai_no: "12426001000456", fssai_expiry: "2027-06-30", ownership: "franchise", franchise_group_id: fgMadurai, tax_regime: "regular", price_list_id: pl, status: "live" });
  const B3 = await ins(db, "branches", { tenant_id: T, code: "DL01", name: "MM Bhavan, Delhi (setup)", address: "Karol Bagh, New Delhi", state: "Delhi", region: "Delhi", ownership: "owned", status: "draft" });

  const counters: Record<string, string> = {};
  for (const [b, code, prefix] of [[B1, "C1", "A"], [B1, "C2", "B"], [B2, "C1", "M"]] as const) counters[`${b}${code}`] = await ins(db, "counters", { tenant_id: T, branch_id: b, code, name: `Counter ${code.slice(1)}`, bill_prefix: prefix });
  const posDev = await ins(db, "devices", { tenant_id: T, branch_id: B1, counter_id: counters[`${B1}C1`], kind: "pos", name: "TN01 POS 1" });
  await ins(db, "devices", { tenant_id: T, branch_id: B1, counter_id: counters[`${B1}C2`], kind: "pos", name: "TN01 POS 2" });
  await ins(db, "devices", { tenant_id: T, branch_id: B1, kind: "captain", name: "TN01 Captain handheld 1" });
  for (const [st, n] of [["dosa", "Dosa tawa"], ["meals", "Meals counter"], ["beverages", "Beverages"], ["sweets", "Sweets"]]) await ins(db, "devices", { tenant_id: T, branch_id: B1, kind: "kds", name: `TN01 KDS ${n}`, station: st });
  await ins(db, "devices", { tenant_id: T, branch_id: B1, counter_id: counters[`${B1}C1`], kind: "printer", name: "TN01 Bill printer 80mm", paper_mm: 80 });
  await ins(db, "devices", { tenant_id: T, branch_id: B2, counter_id: counters[`${B2}C1`], kind: "pos", name: "TN02 POS 1" });
  for (const b of [B1, B2]) for (const p of ["swiggy", "zomato"]) await db.query("insert into platform_status(tenant_id,branch_id,platform) values($1,$2,$3)", [T, b, p]);
  await ins(db, "delivery_zones", { tenant_id: T, branch_id: B1, name: "Within 3 km", charge: 30, max_km: 3 });
  await ins(db, "delivery_zones", { tenant_id: T, branch_id: B1, name: "3 to 6 km", charge: 50, max_km: 6 });

  // floor
  const areas: Record<string, string> = {};
  const layout: [string, string, number][] = [["AC hall", "T", 8], ["Non-AC", "N", 8], ["Family section", "F", 4], ["Outdoor", "O", 4]];
  let sort = 0;
  for (const [name, p, n] of layout) {
    areas[name] = await ins(db, "floor_areas", { tenant_id: T, branch_id: B1, name, sort: sort++ });
    for (let i = 1; i <= n; i++) await ins(db, "dining_tables", { tenant_id: T, branch_id: B1, area_id: areas[name], name: `${p}${i}`, seats: i % 3 === 0 ? 6 : 4, x: ((i - 1) % 4) * 120, y: Math.floor((i - 1) / 4) * 110 });
  }
  const fa = await ins(db, "floor_areas", { tenant_id: T, branch_id: B2, name: "Main hall" });
  for (let i = 1; i <= 6; i++) await ins(db, "dining_tables", { tenant_id: T, branch_id: B2, area_id: fa, name: `M${i}`, seats: 4 });

  // ---- users ----
  const people: [string, string, string, string, string | null, string | null, string | null][] = [
    // code, name, role, pin, branch, franchise, password
    ["HO1", "Suma Narayanan", "head_office", "", null, null, SEED_LOGINS.password.HO1],
    ["BM1", "Priya R", "branch_manager", SEED_LOGINS.pin.BM1, B1, null, null],
    ["C1", "Karthik M", "cashier", SEED_LOGINS.pin.C1, B1, null, null],
    ["C2", "Anitha S", "cashier", SEED_LOGINS.pin.C2, B1, null, null],
    ["CP1", "Ravi K", "captain", SEED_LOGINS.pin.CP1, B1, null, null],
    ["K1", "Murugan P", "kitchen", SEED_LOGINS.pin.K1, B1, null, null],
    ["S1", "Lakshmi D", "storekeeper", SEED_LOGINS.pin.S1, B1, null, null],
    ["RD1", "Selvam T", "delivery_rider", SEED_LOGINS.pin.RD1, B1, null, null],
    ["PUR1", "Dinesh V", "purchase_officer", "", null, null, SEED_LOGINS.password.PUR1],
    ["PRD1", "Kavitha N", "production_supervisor", "", B1, null, SEED_LOGINS.password.PUR1],
    ["ACC1", "Meena Iyer", "accountant", "", null, null, SEED_LOGINS.password.ACC1],
    ["AUD1", "Gopal Rao", "auditor", "", null, null, SEED_LOGINS.password.AUD1],
    ["FO1", "S. Karthikeyan", "franchise_owner", SEED_LOGINS.pin.FO1, null, fgMadurai, SEED_LOGINS.password.FO1],
  ];
  const U: Record<string, string> = {};
  for (const [code, name, role, pin, branch, fg, pw] of people) {
    U[code] = await ins(db, "users", { tenant_id: T, staff_code: code, name, email: `${code.toLowerCase()}@mmbhavan.local`, pin_hash: pin ? hashSecret(pin) : null, password_hash: pw ? hashSecret(pw) : null, lang: code === "C1" ? "ta" : "en" });
    await ins(db, "user_roles", { tenant_id: T, user_id: U[code], role_id: R[role], branch_id: branch, franchise_group_id: fg });
  }
  // a cashier who works in both branches shows role plus scope per branch
  await ins(db, "user_roles", { tenant_id: T, user_id: U.C2, role_id: R.cashier, branch_id: B2 });
  await db.query("update users set two_step=true, totp_secret=$2 where id=$1", [U.HO1, newTotpSecret()]);
  // franchise branch staff
  const FB = await ins(db, "users", { tenant_id: T, staff_code: "MC1", name: "Vijay A", pin_hash: hashSecret("6013") });
  await ins(db, "user_roles", { tenant_id: T, user_id: FB, role_id: R.cashier, branch_id: B2 });
  const FM = await ins(db, "users", { tenant_id: T, staff_code: "MM1", name: "Deepa L", pin_hash: hashSecret("1928") });
  await ins(db, "user_roles", { tenant_id: T, user_id: FM, role_id: R.branch_manager, branch_id: B2 });

  // ---- menu ----
  const cat: Record<string, string> = {};
  const cats: [string, string, string][] = [["Tiffin", "டிபன்", "टिफिन"], ["Meals", "சாப்பாடு", "भोजन"], ["Beverages", "பானங்கள்", "पेय"], ["Sweets", "இனிப்புகள்", "मिठाई"], ["Combos", "காம்போ", "कॉम्बो"]];
  for (const [i, [en, ta, hi]] of cats.entries()) cat[en] = await ins(db, "menu_categories", { tenant_id: T, name_en: en, name_ta: ta, name_hi: hi, sort: i });

  // code, en, ta, hi, category, price, station, prepSecs, from, to, veg, jain, photo
  type It = [string, string, string, string, string, number, string, number, string | null, string | null, boolean, boolean, string | null];
  const items: It[] = [
    ["MD", "Masala Dosa", "மசாலா தோசை", "मसाला डोसा", "Tiffin", 110, "dosa", 420, null, null, true, false, "md"],
    ["IDL", "Idli (2 pc)", "இட்லி", "इडली", "Tiffin", 60, "dosa", 240, null, null, true, true, "idl"],
    ["MV", "Medu Vada", "மெது வடை", "मेदु वड़ा", "Tiffin", 70, "dosa", 300, null, null, true, false, "mv"],
    ["PGL", "Ven Pongal", "வெண் பொங்கல்", "वेन पोंगल", "Tiffin", 95, "dosa", 300, "06:00", "11:30", true, false, "pgl"],
    ["GR", "Ghee Roast", "நெய் ரோஸ்ட்", "घी रोस्ट", "Tiffin", 140, "dosa", 480, null, null, true, false, "gr"],
    ["RD", "Rava Dosa", "ரவா தோசை", "रवा डोसा", "Tiffin", 100, "dosa", 480, null, null, true, false, null],
    ["SD", "Set Dosa (3 pc)", "செட் தோசை", "सेट डोसा", "Tiffin", 80, "dosa", 360, null, null, true, false, null],
    ["PM", "Poori Masala", "பூரி மசாலா", "पूरी मसाला", "Tiffin", 90, "dosa", 420, "06:00", "11:30", true, false, null],
    ["MIS", "Mini Idli Sambar", "மினி இட்லி சாம்பார்", "मिनी इडली सांभर", "Tiffin", 90, "dosa", 300, null, null, true, true, "mis"],
    ["SM", "South Meals", "தென்னிந்திய சாப்பாடு", "साउथ मील्स", "Meals", 180, "meals", 600, "11:30", "15:30", true, false, "sm"],
    ["CR", "Curd Rice", "தயிர் சாதம்", "दही चावल", "Meals", 70, "meals", 180, null, null, true, true, null],
    ["LR", "Lemon Rice", "எலுமிச்சை சாதம்", "नींबू चावल", "Meals", 80, "meals", 240, "11:30", "15:30", true, true, null],
    ["FC", "Filter Coffee", "ஃபில்டர் காபி", "फ़िल्टर कॉफ़ी", "Beverages", 40, "beverages", 120, null, null, true, true, "fc"],
    ["TEA", "Tea", "டீ", "चाय", "Beverages", 25, "beverages", 120, null, null, true, true, null],
    ["BM", "Badam Milk", "பாதாம் பால்", "बादाम दूध", "Beverages", 60, "beverages", 180, null, null, true, true, null],
    ["KSR", "Kesari", "கேசரி", "केसरी", "Sweets", 50, "sweets", 120, null, null, true, false, null],
    ["PYS", "Payasam", "பாயசம்", "पायसम", "Sweets", 60, "sweets", 120, null, null, true, false, null],
    ["MP", "Mysore Pak", "மைசூர் பாக்", "मैसूर पाक", "Sweets", 70, "sweets", 60, null, null, true, false, null],
    ["CMB", "Tiffin Combo", "டிபன் காம்போ", "टिफिन कॉम्बो", "Combos", 150, "dosa", 540, "06:00", "11:30", true, false, null],
  ];
  const I: Record<string, string> = {};
  for (const [code, en, ta, hi, c, price, station, prep, from, to, veg, jain, photo] of items) {
    I[code] = await ins(db, "menu_items", { tenant_id: T, category_id: cat[c], short_code: code, name_en: en, name_ta: ta, name_hi: hi, veg, jain, station, prep_secs: prep, serve_from: from, serve_to: to, photo: dishPhoto((photo ?? code).toLowerCase()), packing_charge: station === "beverages" ? 5 : 10, tax_rate: 5, sac: "9963", allergens: code === "MP" || code === "BM" ? ["nuts", "milk"] : [] });
    await ins(db, "price_list_entries", { tenant_id: T, price_list_id: pl, item_id: I[code], price, effective_from: "2026-01-01T00:00:00+05:30" });
    await ins(db, "price_list_entries", { tenant_id: T, price_list_id: plApp, item_id: I[code], price: Math.round(price * 1.12), effective_from: "2026-01-01T00:00:00+05:30" });
  }
  await ins(db, "item_variants", { tenant_id: T, item_id: I.GR, name_en: "Extra ghee", name_ta: "கூடுதல் நெய்", price_delta: 15, is_addon: true });
  await ins(db, "item_variants", { tenant_id: T, item_id: I.MD, name_en: "Extra chutney", name_ta: "கூடுதல் சட்னி", price_delta: 10, is_addon: true });
  await ins(db, "item_variants", { tenant_id: T, item_id: I.SM, name_en: "Half meals", name_ta: "அரை சாப்பாடு", price_delta: -60, is_addon: false });
  await ins(db, "item_variants", { tenant_id: T, item_id: I.SM, name_en: "With extra sweet", name_ta: "கூடுதல் இனிப்புடன்", price_delta: 30, is_addon: true });
  await ins(db, "todays_pick", { tenant_id: T, item_id: I.SM, price: 180, serve_until: "15:30", set_by: U.HO1 });

  // ---- materials, recipes, stores, stock ----
  type M = [string, string, string | null, number, boolean, boolean, number, number, number]; // name, unit, purchaseUnit, factor, perishable, semi, cost, reorder, opening
  const mats: M[] = [
    ["Rice", "kg", "bag 25 kg", 25, false, false, 52, 40, 120], ["Urad dal", "kg", "bag 25 kg", 25, false, false, 118, 15, 40],
    ["Idli batter", "kg", null, 1, true, true, 38, 20, 60], ["Dosa batter", "kg", null, 1, true, true, 36, 20, 80],
    ["Potato", "kg", null, 1, true, false, 34, 15, 40], ["Onion", "kg", null, 1, true, false, 30, 15, 35],
    ["Sunflower oil", "l", "tin 15 l", 15, false, false, 128, 15, 40], ["Ghee", "kg", "tin 15 kg", 15, false, false, 560, 5, 14],
    ["Milk", "l", null, 1, true, false, 54, 30, 90], ["Coffee powder", "kg", "pack 1 kg", 1, false, false, 640, 4, 10],
    ["Sugar", "kg", "bag 50 kg", 50, false, false, 44, 10, 40], ["Tea powder", "kg", null, 1, false, false, 380, 2, 6],
    ["Sambar", "kg", null, 1, true, true, 46, 15, 50], ["Coconut chutney", "kg", null, 1, true, true, 58, 8, 25],
    ["Rava", "kg", "bag 25 kg", 25, false, false, 46, 10, 30], ["Wheat flour", "kg", "bag 25 kg", 25, false, false, 40, 10, 30],
    ["Pongal mix", "kg", null, 1, true, true, 70, 8, 20], ["Curd", "l", null, 1, true, false, 60, 10, 25],
    ["Mixed vegetables", "kg", null, 1, true, false, 48, 15, 45], ["Banana leaf", "nos", "bundle 100", 100, true, false, 3, 100, 400],
    ["Semolina sweet mix", "kg", null, 1, false, false, 82, 5, 15], ["Gram flour", "kg", "bag 25 kg", 25, false, false, 88, 5, 18], ["Cashew", "kg", null, 1, false, false, 760, 1, 3],
  ];
  const MT: Record<string, string> = {};
  for (const [name, unit, pu, f, per, semi, cost, , ] of mats)
    MT[name] = await ins(db, "materials", { tenant_id: T, name, unit, purchase_unit: pu, purchase_factor: f, perishable: per, semi_finished: semi, last_cost: cost, brand_critical: ["Coffee powder", "Ghee"].includes(name) });

  const recipe = async (code: string, lines: [string, number][], yieldQty = 1, wastage = 0) => {
    const rid = await ins(db, "recipes", { tenant_id: T, item_id: I[code], version: 1, effective_from: "2026-01-01T00:00:00+05:30", yield_qty: yieldQty, wastage_pct: wastage, created_by: U.HO1 });
    for (const [m, q] of lines) await ins(db, "recipe_lines", { recipe_id: rid, material_id: MT[m], qty: q });
  };
  await recipe("MD", [["Dosa batter", 0.12], ["Potato", 0.1], ["Onion", 0.03], ["Sunflower oil", 0.015], ["Sambar", 0.08], ["Coconut chutney", 0.05]]);
  await recipe("IDL", [["Idli batter", 0.15], ["Sambar", 0.08], ["Coconut chutney", 0.04]]);
  await recipe("MV", [["Urad dal", 0.06], ["Sunflower oil", 0.04], ["Onion", 0.01], ["Sambar", 0.05], ["Coconut chutney", 0.04]]);
  await recipe("PGL", [["Pongal mix", 0.16], ["Ghee", 0.015], ["Sambar", 0.08], ["Coconut chutney", 0.04]]);
  await recipe("GR", [["Dosa batter", 0.13], ["Ghee", 0.03], ["Sambar", 0.08], ["Coconut chutney", 0.05]]);
  await recipe("RD", [["Rava", 0.08], ["Sunflower oil", 0.02], ["Onion", 0.02], ["Coconut chutney", 0.05]]);
  await recipe("SD", [["Dosa batter", 0.15], ["Sambar", 0.08], ["Coconut chutney", 0.05]]);
  await recipe("MIS", [["Idli batter", 0.12], ["Sambar", 0.18]]);
  await recipe("SM", [["Rice", 0.16], ["Sambar", 0.12], ["Mixed vegetables", 0.15], ["Curd", 0.08], ["Sunflower oil", 0.01], ["Banana leaf", 1], ["Semolina sweet mix", 0.04]]);
  await recipe("CR", [["Rice", 0.12], ["Curd", 0.14]]);
  await recipe("FC", [["Milk", 0.13], ["Coffee powder", 0.012], ["Sugar", 0.012]]);
  await recipe("TEA", [["Milk", 0.12], ["Tea powder", 0.004], ["Sugar", 0.012]]);
  await recipe("KSR", [["Semolina sweet mix", 0.09], ["Ghee", 0.02], ["Sugar", 0.03], ["Cashew", 0.004]]);
  // semi-finished recipes (per 1 kg)
  const sub = async (name: string, lines: [string, number][]) => {
    const rid = await ins(db, "recipes", { tenant_id: T, material_id: MT[name], version: 1, effective_from: "2026-01-01T00:00:00+05:30", yield_qty: 1, wastage_pct: 3, created_by: U.HO1 });
    for (const [m, q] of lines) await ins(db, "recipe_lines", { recipe_id: rid, material_id: MT[m], qty: q });
  };
  await sub("Dosa batter", [["Rice", 0.6], ["Urad dal", 0.2]]);
  await sub("Idli batter", [["Rice", 0.55], ["Urad dal", 0.22]]);

  const stM = await ins(db, "stores", { tenant_id: T, branch_id: B1, name: "Main store", kind: "main" });
  const stK = await ins(db, "stores", { tenant_id: T, branch_id: B1, name: "Kitchen", kind: "kitchen" });
  const stC = await ins(db, "stores", { tenant_id: T, branch_id: B1, name: "Central kitchen", kind: "central" });
  await ins(db, "stores", { tenant_id: T, branch_id: B2, name: "Main store", kind: "main" });
  for (const [name, , , , , , cost, reorder, opening] of mats) {
    await db.query("insert into stock_levels(tenant_id,store_id,material_id,qty,avg_cost,reorder_level,par_level) values($1,$2,$3,$4,$5,$6,$7)", [T, stM, MT[name], opening, cost, reorder, reorder * 3]);
    await db.query("insert into stock_moves(tenant_id,store_id,material_id,qty,unit_cost,kind,reason,by_user) values($1,$2,$3,$4,$5,'opening','Opening stock',$6)", [T, stM, MT[name], opening, cost, U.S1]);
    await db.query("insert into stock_batches(tenant_id,store_id,material_id,batch_no,qty,cost,expiry) values($1,$2,$3,'OPEN',$4,$5,$6)", [T, stM, MT[name], opening, cost, mats.find((m) => m[0] === name)![4] ? "2027-01-20" : null]);
  }
  void stK; void stC;

  // ---- vendors, customers, credit ----
  const v1 = await ins(db, "vendors", { tenant_id: T, name: "Sri Lakshmi Provisions", gstin: "33AABCS1234B1Z2", fssai_no: "12418001000777", fssai_expiry: "2027-09-01", payment_terms_days: 15 });
  const v2 = await ins(db, "vendors", { tenant_id: T, name: "Aavin Dairy Supplier", gstin: "33AABCA7777C1Z9", fssai_no: "12418001000888", fssai_expiry: "2027-04-01", payment_terms_days: 7 });
  await ins(db, "vendors", { tenant_id: T, name: "Local Vegetable Mandi", food_vendor: true, approved: false });
  for (const [m, rate] of [["Rice", 52], ["Urad dal", 118], ["Sugar", 44], ["Sunflower oil", 128], ["Rava", 46]] as const) await db.query("insert into vendor_rates values($1,$2,$3)", [v1, MT[m], rate]);
  await db.query("insert into vendor_rates values($1,$2,$3)", [v2, MT.Milk, 54]);

  const cust = async (phone: string, name: string, pts: number, consent: boolean, tags: string[] = [], fg: string | null = null) => ins(db, "customers", { tenant_id: T, phone, name, points: pts, consent_marketing: consent, consent_at: consent ? new Date().toISOString() : null, tags, visits: 6, total_spend: 2400, franchise_group_id: fg });
  const c1 = await cust("9840012345", "Arun Kumar", 120, true, ["regular"]);
  await cust("9841122334", "Meera Subramanian", 40, false);
  const c3 = await cust("9444455667", "Sri Murugan Temple Trust", 0, false, ["temple trust"]);
  await ins(db, "customer_addresses", { tenant_id: T, customer_id: c1, label: "Home", line: "23, Beach Road, Thiruchendur", zone: "Within 3 km" });
  await ins(db, "credit_accounts", { tenant_id: T, customer_id: c3, name: "Sri Murugan Temple Trust", credit_limit: 50000, terms_days: 30, approved_by: U.BM1 });

  // ---- sample shift (Shift 148, open since 4:00 pm) ----
  await db.query("insert into shifts(tenant_id,branch_id,counter_id,no,cashier_id,business_date,opened_at,float_counts,float_total) values($1,$2,$3,148,$4,current_date,date_trunc('day', now()) + interval '10 hours 30 minutes','{\"500\":4,\"100\":10,\"50\":10,\"20\":10,\"10\":10}',3800)", [T, B1, counters[`${B1}C1`], U.C1]);
  for (const [k, p, s] of [["email", "feedback", "Thank you for dining at {{branch}}. How was your visit? Rate us 1 to 5: {{link}}"], ["day_end", "summary", "{{branch}} day end: sales {{sales}}, bills {{bills}}, cash difference {{diff}}"]])
    await ins(db, "message_templates", { tenant_id: T, kind: p, channel: "whatsapp", body: s }), void k;

  // ---- outside restaurant (white-label and isolation) ----
  const T2 = await ins(db, "tenants", { slug: "spiceroute", name: "Spice Route Kitchen", app_name: "Spice Route", logo_url: null, primary_color: "#7A1F2B", accent_color: "#1F5F7A", bill_header: "Coastal kitchen", bill_footer: "See you again", prices_tax_inclusive: true });
  const R2 = await roles(db, T2);
  const SB = await ins(db, "branches", { tenant_id: T2, code: "SR01", name: "Spice Route, Kochi", address: "MG Road, Kochi, Kerala", state: "Kerala", gstin: "32AAKCS5678B1Z1", fssai_no: "11321001000999", fssai_expiry: "2027-12-01", tax_regime: "regular", status: "live" });
  const spl = await ins(db, "price_lists", { tenant_id: T2, name: "Standard" });
  await db.query("update branches set price_list_id=$2 where id=$1", [SB, spl]);
  const sc = await ins(db, "counters", { tenant_id: T2, branch_id: SB, code: "C1", name: "Counter 1", bill_prefix: "S" });
  void sc;
  const own = await ins(db, "users", { tenant_id: T2, staff_code: "OWN1", name: "Joseph Mathew", email: "owner@spiceroute.local", password_hash: hashSecret(SEED_LOGINS.outside.password), pin_hash: hashSecret(SEED_LOGINS.outside.pin) });
  await ins(db, "user_roles", { tenant_id: T2, user_id: own, role_id: R2.head_office });
  const sat = await ins(db, "menu_categories", { tenant_id: T2, name_en: "Mains" });
  const sitem = await ins(db, "menu_items", { tenant_id: T2, category_id: sat, short_code: "FM", name_en: "Fish Moilee", veg: false, station: "meals", tax_rate: 5 });
  await ins(db, "price_list_entries", { tenant_id: T2, price_list_id: spl, item_id: sitem, price: 320, effective_from: "2026-01-01T00:00:00+05:30" });

  void posDev; void B3;
  return { skipped: false, tenant: T, branch: B1 };
}
