"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Minus, Plus, Search, X, Printer, UtensilsCrossed, ShoppingBag, Bike, Pause, Receipt, StickyNote, UserRound, TriangleAlert, Banknote, Smartphone, CreditCard, Wallet, BookUser, CheckCircle2 } from "lucide-react";
import QRCode from "qrcode";
import { ApiError, inr, rpc, useEvents, useLoad } from "@/lib/api";
import { useApp, Modal, Busy, Loading, Pill, Empty } from "@/components/kit";
import Dish from "@/components/Dish";
import { uploadPhoto } from "@/components/PhotoPicker";
import { Camera } from "lucide-react";
import { priceOrder, type Channel } from "@/lib/billing";
import { cachedMenu, cacheMenu, enqueueOffline, ensureBlock } from "@/lib/offline";
import { drawReceipt, printCanvas, sendToPrinter, toEscPos, type ReceiptData } from "@/lib/receipt";

type Item = { id: string; short_code: string; name_en: string; name_ta: string | null; category_id: string; veg: boolean; price: number | null; tax_rate: number; packing_charge: number; photo: string | null; available: boolean; serve_from: string | null; serve_to: string | null; station: string; allergens: string[]; upcoming?: any[] };
type Variant = { id: string; item_id: string; name_en: string; price_delta: number; is_addon: boolean };
type Line = { key: string; itemId: string; qty: number; variantIds: string[]; notes: string; sent?: boolean; id?: string; name?: string; rate?: number; taxRate?: number; packing?: number };
type Catalog = { items: Item[]; categories: { id: string; name_en: string }[]; variants: Variant[]; tenant: any; counters: any[]; zones: any[]; pick: any };

const CH: { id: Channel; label: string; icon: any }[] = [{ id: "dine_in", label: "Dine in", icon: UtensilsCrossed }, { id: "takeaway", label: "Takeaway", icon: ShoppingBag }, { id: "own_delivery", label: "Delivery", icon: Bike }];
const DENOMS = [10, 20, 50, 100, 200, 500, 2000];
const inWindow = (from: string | null, to: string | null) => { if (!from || !to) return true; const ist = new Date(Date.now() + 5.5 * 3600e3); const m = ist.getUTCHours() * 60 + ist.getUTCMinutes(); const f = (x: string) => +x.slice(0, 2) * 60 + +x.slice(3, 5); return m >= f(from) && m <= f(to); };
const uid = () => Math.random().toString(36).slice(2, 9);

export default function Pos() {
  const { branchId, branch, me, can, toast, guarded, lang } = useApp();
  const canEditMenu = can("menu", "E");
  const sp = useSearchParams();
  const { data: live, error, loading, reload } = useLoad<Catalog>(branchId ? "pos.catalog" : null, { branchId }, [branchId]);
  const [cat, setCat] = useState("all"); const [q, setQ] = useState(""); const [vegOnly, setVegOnly] = useState(false);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [lines, setLines] = useState<Line[]>([]);
  const [channel, setChannel] = useState<Channel>("takeaway"); const [tableId, setTableId] = useState<string>(""); const [covers, setCovers] = useState(2);
  const [counterId, setCounterId] = useState("");
  const [orderId, setOrderId] = useState<string | null>(null); const [orderInfo, setOrderInfo] = useState<any>(null);
  const [phone, setPhone] = useState(""); const [cust, setCust] = useState<any>(null); const [redeem, setRedeem] = useState(0);
  const [disc, setDisc] = useState(0); const [zone, setZone] = useState(""); const [address, setAddress] = useState(""); const [removeSvc, setRemoveSvc] = useState(false);
  const [variantFor, setVariantFor] = useState<Item | null>(null); const [noteFor, setNoteFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [payOpen, setPayOpen] = useState(false); const [receipt, setReceipt] = useState<any>(null);
  const capsQ = useLoad<any[]>(branchId ? "floor.captains" : null, { branchId }, [branchId]); const captains = capsQ.data;
  const [tables, setTables] = useState<any[]>([]); const [held, setHeld] = useState<any[]>([]); const [online, setOnline] = useState(true);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { const on = () => setOnline(navigator.onLine); on(); window.addEventListener("online", on); window.addEventListener("offline", on); return () => { window.removeEventListener("online", on); window.removeEventListener("offline", on); }; }, []);
  useEffect(() => { if (live) { setCatalog(live); cacheMenu(branchId, live).catch(() => {}); } }, [live, branchId]);
  useEffect(() => { if (!live && error && branchId) cachedMenu(branchId).then((c) => c && setCatalog(c)); }, [live, error, branchId]);
  useEffect(() => {
    if (!catalog) return;
    const open = catalog.counters.find((c) => c.shift && c.shift.cashier_id === me.id) ?? catalog.counters.find((c) => c.shift) ?? catalog.counters[0];
    setCounterId((c) => c || open?.id || "");
  }, [catalog, me.id]);
  const counter = catalog?.counters.find((c) => c.id === counterId);
  useEffect(() => { if (counterId && navigator.onLine) ensureBlock(counterId).catch(() => {}); }, [counterId]);
  const loadTables = useCallback(() => { if (branchId && navigator.onLine) rpc("floor.state", { branchId }).then((f) => setTables(f.tables ?? [])).catch(() => {}); }, [branchId]);
  useEffect(loadTables, [loadTables]);
  const [openOrders, setOpenOrders] = useState<any[]>([]);
  const loadHeld = useCallback(() => { if (branchId && navigator.onLine && can("orders")) { rpc("order.list", { branchId, heldOnly: true }).then(setHeld).catch(() => {}); rpc("order.list", { branchId, openOnly: true }).then(setOpenOrders).catch(() => {}); } }, [branchId, can]);
  useEvents(["order", "kot"], loadHeld);   // keep the open and saved order lists current
  useEffect(loadHeld, [loadHeld]);

  // open an existing order from the floor or orders screen
  const openOrder = useCallback(async (id: string) => {
    try {
      const d = await rpc("order.get", { orderId: id }); const o = d.order;
      setOrderId(o.id); setOrderInfo(o); setChannel(o.channel); setTableId(o.table_id ?? ""); setCovers(o.covers ?? 2); setCounterId(o.counter_id ?? "");
      setLines(d.items.filter((i: any) => !i.cancelled).map((i: any) => ({ key: i.id, id: i.id, itemId: i.item_id, qty: Number(i.qty), variantIds: [], notes: i.notes ?? "", sent: i.kitchen_status !== "unsent", name: i.name, rate: Number(i.rate), taxRate: Number(i.tax_rate), packing: 0 })));
      setDisc(Number(o.discount_pct ?? 0)); setZone(o.delivery_zone ?? ""); setAddress(o.delivery_address ?? "");
      if (o.customer_phone) { setPhone(o.customer_phone); setCust({ name: o.customer_name, phone: o.customer_phone }); }
    } catch (e: any) { toast(e.message, "err"); }
  }, [toast]);
  useEffect(() => { const o = sp.get("order"); if (o) openOrder(o); const t = sp.get("table"); if (t) { setChannel("dine_in"); setTableId(t); const f = tables.find((x) => x.id === t); if (f?.order?.id) openOrder(f.order.id); } }, [sp, openOrder, tables]);

  const items = catalog?.items ?? [];
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const variantsOf = useCallback((id: string) => (catalog?.variants ?? []).filter((v) => v.item_id === id), [catalog]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((i) => (cat === "all" || i.category_id === cat) && (!vegOnly || i.veg) && (!s || i.name_en.toLowerCase().includes(s) || (i.name_ta ?? "").includes(q.trim()) || i.short_code.toLowerCase().includes(s)));
  }, [items, cat, q, vegOnly]);

  // ---- cart pricing (preview; the server reprices every order)
  const t = catalog?.tenant; const regime = (branch?.tax_regime ?? "regular") as "regular" | "composition";
  const priced = useMemo(() => {
    const ls = lines.map((l) => {
      const it = byId.get(l.itemId); const vs = variantsOf(l.itemId).filter((v) => l.variantIds.includes(v.id));
      const rate = l.rate ?? ((it?.price ?? 0) + vs.reduce((s, v) => s + v.price_delta, 0));
      return { qty: l.qty, rate, taxRate: l.taxRate ?? it?.tax_rate ?? 5, packing: channel === "dine_in" ? 0 : (it?.packing_charge ?? 0) };
    });
    const zc = channel === "own_delivery" ? catalog?.zones.find((z) => z.name === zone)?.charge ?? 0 : 0;
    const pointsValue = redeem * (t?.loyalty_point_value ?? 1);
    return priceOrder(ls, { regime, inclusive: !!t?.prices_tax_inclusive, channel, discountPct: disc || undefined, pointsValue, serviceChargePct: t?.service_charge_on && !removeSvc && channel === "dine_in" ? t.service_charge_pct : 0, deliveryCharge: zc, extraTaxRate: 5, rounding: t?.rounding ?? "rupee" });
  }, [lines, byId, variantsOf, channel, disc, redeem, regime, t, zone, catalog, removeSvc]);

  function add(it: Item, variantIds: string[] = [], notes = "") {
    if (!it.available) return toast(`${it.name_en} is unavailable`, "err");
    if (!inWindow(it.serve_from, it.serve_to)) return toast(`${it.name_en} is served ${String(it.serve_from).slice(0, 5)} to ${String(it.serve_to).slice(0, 5)}`, "err");
    if (it.price == null) return toast(`${it.name_en} has no price`, "err");
    setLines((ls) => { const k = ls.find((l) => !l.sent && l.itemId === it.id && l.variantIds.join() === variantIds.join() && l.notes === notes); return k ? ls.map((l) => (l === k ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { key: uid(), itemId: it.id, qty: 1, variantIds, notes }]; });
  }
  function tap(it: Item) { const vs = variantsOf(it.id); if (vs.length) setVariantFor(it); else add(it); }
  const setQty = (k: string, d: number) => setLines((ls) => ls.flatMap((l) => (l.key !== k ? [l] : l.sent ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: l.qty + d }])));

  function reset(keepReceipt = false) { setLines([]); setOrderId(null); setOrderInfo(null); setDisc(0); setRedeem(0); setPhone(""); setCust(null); setZone(""); setAddress(""); setRemoveSvc(false); setTableId(""); if (!keepReceipt) setReceipt(null); loadTables(); loadHeld(); }

  async function lookup() {
    if (!/^[6-9]\d{9}$/.test(phone)) return toast("Enter a 10 digit mobile number", "err");
    try { const c = await rpc("customer.lookup", { phone }); setCust(c ?? { phone, name: cust?.name ?? "", isNew: true }); } catch (e: any) { toast(e.message, "err"); }
  }

  const payload = useCallback(() => ({
    orderId: orderId ?? undefined, branchId, counterId, channel, tableId: channel === "dine_in" ? tableId : undefined, covers: channel === "dine_in" ? covers : undefined,
    lines: lines.filter((l) => !l.sent).map((l) => ({ itemId: l.itemId, qty: l.qty, variantIds: l.variantIds, notes: l.notes || undefined })),
    discountPct: disc || undefined, customerPhone: phone || undefined, customerName: cust?.name || undefined, pointsToRedeem: redeem || undefined, removeServiceCharge: removeSvc || undefined, deliveryZone: zone || undefined, deliveryAddress: address || undefined,
  }), [orderId, branchId, counterId, channel, tableId, covers, lines, disc, phone, cust, redeem, removeSvc, zone, address]);

  /** Save the order, retrying once with a manager PIN if the discount needs one. */
  async function save(): Promise<any | null> {
    if (!counterId) { toast("Choose a counter", "err"); return null; }
    if (channel === "dine_in" && !tableId) { toast("Pick a table for a dine-in order", "err"); return null; }
    if (channel === "own_delivery" && (!zone || !address.trim())) { toast("Choose a delivery zone and enter the address", "err"); return null; }
    if (!lines.some((l) => !l.sent) && orderId) return orderInfo ?? { id: orderId };
    const r = await guarded<any>("order.save", payload(), `A ${disc}% discount is above your limit`);
    if (!r) return null;
    setOrderId(r.order.id); setOrderInfo(r.order); return r.order;
  }
  async function fire(rush = false) {
    setBusy(true);
    try {
      const o = await save(); if (!o) return;
      if (lines.some((l) => !l.sent)) await rpc("order.kot", { orderId: o.id, rush });
      toast(`Sent to kitchen`); reset();
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  }
  async function hold() {
    setBusy(true);
    try { const o = await save(); if (!o) return; await rpc("order.hold", { orderId: o.id, hold: true }); toast("Order held"); reset(); } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  }
  async function billAndPay() {
    setBusy(true);
    try {
      if (!navigator.onLine) return setPayOpen(true);
      const o = await save(); if (!o) return;
      if (lines.some((l) => !l.sent)) await rpc("order.kot", { orderId: o.id }).catch((e: ApiError) => { if (e.code !== "nothing_to_send") throw e; });
      const b = await rpc("order.bill", { orderId: o.id }); setOrderInfo(b); setPayOpen(true);
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  }
  async function showReceipt(id: string, kind: ReceiptData["kind"] = "bill") {
    const d = await rpc("order.get", { orderId: id }); const o = d.order;
    setReceipt({ order: { ...o, table_name: o.table_name }, items: d.items, payments: d.payments, branch: { name: o.branch_name, address: o.address, gstin: o.gstin, fssai_no: o.fssai_no, tax_regime: o.tax_regime }, header: catalog?.tenant.bill_header, footer: catalog?.tenant.bill_footer, billLangs: branch?.bill_langs ?? catalog?.tenant.bill_langs, upiVpa: branch?.upi_vpa, brand: me.brand?.app_name, kind });
  }

  if (!branchId) return <Empty text="No branch is assigned to your sign-in." />;
  if (!catalog) return loading ? <Loading /> : <Loading error={error} retry={reload} />;
  const noShift = counter && !counter.shift;
  const unsent = lines.filter((l) => !l.sent).length;
  const cartLines = lines.map((l) => ({ ...l, it: byId.get(l.itemId), vs: variantsOf(l.itemId).filter((v) => l.variantIds.includes(v.id)) }));

  return (
    <div className="grid gap-4 grid-cols-[minmax(0,1fr)] min-[820px]:grid-cols-[minmax(0,1fr)_320px] min-[1280px]:grid-cols-[minmax(0,1fr)_380px] items-start">
      <div>
        {noShift && <div className="rounded-2xl px-4 py-3 mb-3 flex items-center gap-3 text-[13px] font-semibold" style={{ background: "var(--warning-soft)", color: "var(--warning)" }}><TriangleAlert size={16} />No shift is open on {counter.name}. Billing is blocked until a shift is open.<Link className="btn btn-primary !py-1.5 ml-auto" href="/shift">Open shift</Link></div>}
        {!online && <div className="rounded-2xl px-4 py-3 mb-3 text-[13px] font-semibold" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>You are offline. Bills continue with numbers reserved for this counter and sync when the connection returns.</div>}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="relative flex-1 min-w-[220px]"><Search size={15} className="absolute left-3 top-3.5 text-ink3" /><input ref={searchRef} className="field !pl-9 touch" placeholder="Search for a dish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search menu" /></div>
          <button className={`chip touch press ${vegOnly ? "on" : ""}`} onClick={() => setVegOnly(!vegOnly)} aria-pressed={vegOnly}>Veg only</button>
          <span className="seg-ico" role="group" aria-label="View"><button aria-pressed={view === "grid"} onClick={() => setView("grid")}>Grid</button><button aria-pressed={view === "list"} onClick={() => setView("list")}>List</button></span>
          {catalog.counters.length > 1 && <select className="field !w-auto touch" value={counterId} onChange={(e) => setCounterId(e.target.value)} aria-label="Counter">{catalog.counters.map((c) => <option key={c.id} value={c.id}>{c.name}{c.shift ? "" : " (no shift)"}</option>)}</select>}
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2 mb-3" role="group" aria-label="Categories">
          <button className={`chip touch press shrink-0 ${cat === "all" ? "on" : ""}`} aria-pressed={cat === "all"} onClick={() => setCat("all")}>All items<span className="ml-2 opacity-70 num">{items.length}</span></button>
          {catalog.categories.map((c) => <button key={c.id} className={`chip touch press shrink-0 ${cat === c.id ? "on" : ""}`} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.name_en}<span className="ml-2 opacity-70 num">{items.filter((i) => i.category_id === c.id).length}</span></button>)}
        </div>
        {catalog.pick && cat === "all" && !q && <button className="w-full text-left rounded-2xl p-4 mb-3 flex items-center gap-4 press" style={{ background: "var(--accent-soft)" }} onClick={() => { const it = byId.get(catalog.pick.item_id); if (it) tap(it); }}><div className="t-caption" style={{ color: "var(--accent)" }}>TODAY&apos;S PICK</div><div className="font-extrabold flex-1">{catalog.pick.name_en}</div><div className="font-extrabold num">{inr(catalog.pick.price)}</div></button>}
        {!shown.length && <Empty text="No dish matches. Try another word or category." />}
        <div className="flex items-start border border-line rounded-xl overflow-hidden bg-white">
        <div className="flex-1 min-w-0 p-3 min-[1000px]:max-h-[calc(100vh-250px)] min-[1000px]:overflow-y-auto">
        <div className={`grid gap-2.5 ${view === "list" ? "" : ""}`} style={{ gridTemplateColumns: view === "list" ? "1fr" : "repeat(auto-fill,minmax(250px,1fr))" }}>
          {shown.map((it) => {
            const off = !it.available || !inWindow(it.serve_from, it.serve_to) || it.price == null;
            const inCart = lines.filter((l) => l.itemId === it.id).reduce((s, l) => s + l.qty, 0);
            const why = !it.available ? "Not available" : !inWindow(it.serve_from, it.serve_to) ? `From ${String(it.serve_from).slice(0, 5)}` : it.price == null ? "No price set" : "";
            return (
              <div key={it.id} className="relative group">
                <button onClick={() => tap(it)} disabled={off} className="dish-row w-full press" aria-label={`${it.name_en}, ${inr(it.price)}`}>
                  <span className="dish-thumb"><Dish src={it.photo} name={it.name_en} code={it.short_code} className="absolute inset-0 w-full h-full" /></span>
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="flex items-start gap-1.5"><span className="mt-[3px] w-3.5 h-3.5 rounded-[3px] border-[1.5px] grid place-items-center shrink-0" style={{ borderColor: it.veg ? "#1B7F4B" : "#B3261E" }} aria-label={it.veg ? "Vegetarian" : "Non vegetarian"}><span className="w-1.5 h-1.5 rounded-full" style={{ background: it.veg ? "#1B7F4B" : "#B3261E" }} /></span><span className="font-semibold text-[14px] leading-snug">{it.name_en}</span></span>
                    {it.name_ta && <span className="ta text-[12px] text-ink3 pl-5">{it.name_ta}</span>}
                    <span className="mt-auto flex items-center pl-5"><span className="font-semibold num text-[14px]">{it.price != null ? inr(it.price) : ""}</span>{why && <span className="ml-2 text-[11.5px] font-semibold" style={{ color: "var(--danger)" }}>{why}</span>}</span>
                  </span>
                  {!off && <span className="self-end w-8 h-8 rounded-lg border border-line grid place-items-center text-ink2 group-hover:bg-[var(--primary)] group-hover:text-white group-hover:border-[var(--primary)]"><Plus size={16} strokeWidth={2.2} /></span>}
                  {inCart > 0 && <span className="absolute -top-2 -right-2 min-w-6 h-6 rounded-full text-[12px] font-bold px-1.5 grid place-items-center num text-white" style={{ background: "var(--primary)" }}>{inCart}</span>}
                </button>
                {canEditMenu && <label className="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-white/95 grid place-items-center cursor-pointer opacity-0 group-hover:opacity-100 focus-within:opacity-100 shadow" title={it.photo ? "Change photo" : "Add photo"}><Camera size={12} /><input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; try { const url = await uploadPhoto(f); await rpc("menu.setPhoto", { itemId: it.id, photo: url }); toast("Photo saved"); reload(); } catch (x: any) { toast(x.message, "err"); } }} /></label>}
              </div>
            );
          })}
        </div>
        </div>
        </div>
      </div>

      <aside className="card p-4 min-[820px]:sticky min-[820px]:top-[72px]" aria-label="Current order">
        <div className="lbl">Order type</div>
        <div className="flex gap-2 mb-3">{CH.map((c) => <button key={c.id} disabled={!!orderId} className={`chip press flex-1 justify-center touch ${channel === c.id ? "on" : ""}`} onClick={() => setChannel(c.id)}><c.icon size={15} />{c.label}</button>)}</div>
        {channel === "dine_in" && <div className="grid grid-cols-[1fr_90px] gap-x-2 gap-y-0.5 mb-3"><label className="lbl">Table</label><label className="lbl">Guests</label>
          <select className="field touch" value={tableId} onChange={(e) => setTableId(e.target.value)} disabled={!!orderId} aria-label="Table"><option value="">Choose table</option>{tables.map((x) => <option key={x.id} value={x.id} disabled={!orderId && !["free", "reserved", "needs_cleaning"].includes(x.status) && !x.order}>{x.name} · {x.seats} seats · {String(x.status).replace(/_/g, " ")}</option>)}</select>
          <input className="field touch num" type="number" min={1} max={30} value={covers} onChange={(e) => setCovers(Math.max(1, Number(e.target.value) || 1))} aria-label="Covers" />
          <label className="lbl col-span-2 mt-2">Waiter</label>
          {can("floor", "E") && tableId ? <select className="field touch col-span-2" value={tables.find((x) => x.id === tableId)?.captain_id ?? ""} onChange={async (e) => { try { await rpc("floor.captain", { tableId, captainId: e.target.value || null }); loadTables(); } catch (er: any) { toast(er.message, "err"); } }} aria-label="Waiter"><option value="">Not assigned</option>{(captains ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            : <div className="field touch col-span-2 !bg-[#F6F8F7] text-ink2">{tableId ? tables.find((x) => x.id === tableId)?.captain_name ?? "Not assigned" : "Choose a table first"}</div>}
        </div>}
        {channel === "own_delivery" && <div className="grid gap-2 mb-3"><select className="field touch" value={zone} onChange={(e) => setZone(e.target.value)} aria-label="Delivery zone"><option value="">Delivery zone</option>{catalog.zones.map((z) => <option key={z.id} value={z.name}>{z.name} · {inr(z.charge)}</option>)}</select><input className="field touch" placeholder="Delivery address" value={address} onChange={(e) => setAddress(e.target.value)} /></div>}
        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 mb-3"><label className="lbl">Customer name</label><label className="lbl">Mobile number</label>
          <input className="field touch" placeholder="Optional" value={cust?.name ?? ""} onChange={(e) => setCust({ ...(cust ?? { phone, isNew: true }), name: e.target.value })} aria-label="Customer name" />
          <div className="flex gap-1.5"><input className="field touch num min-w-0" inputMode="numeric" maxLength={10} placeholder="10 digits" value={phone} onChange={(e) => { setPhone(e.target.value.replace(/\D/g, "")); setCust(cust?.name ? { name: cust.name, phone: "", isNew: true } : null); setRedeem(0); }} onKeyDown={(e) => e.key === "Enter" && lookup()} aria-label="Customer mobile" /><button className="btn touch" onClick={lookup}>Find</button></div></div>
        {cust && <div className="rounded-xl px-3 py-2 mb-3 text-[13px] flex items-center gap-2" style={{ background: "var(--primary-soft)" }}><span className="font-bold flex-1">{cust.isNew ? "New customer, saved with this bill" : "Returning customer"}</span>{cust.points > 0 && <><span className="t-small">{cust.points} pts</span><input className="field !w-20 !py-1 num" type="number" min={0} max={cust.points} value={redeem || ""} placeholder="Redeem" onChange={(e) => setRedeem(Math.min(cust.points, Math.max(0, Number(e.target.value) || 0)))} aria-label="Points to redeem" /></>}</div>}

        <div className="max-h-[38vh] overflow-y-auto -mx-1 px-1" aria-live="polite">
          {!cartLines.length && <Empty text="Tap a dish to start the order." art="/illustrations/cashier.png" />}
          {cartLines.map((l) => (
            <div key={l.key} className="py-2.5 border-b border-line last:border-0">
              <div className="flex items-start gap-2">
                <div className="flex-1"><div className="font-bold text-[13.5px] leading-tight">{l.name ?? l.it?.name_en}{l.vs.length > 0 && <span className="t-small font-semibold"> ({l.vs.map((v) => v.name_en).join(", ")})</span>}</div>{l.notes && <div className="t-small">Note: {l.notes}</div>}{l.sent && <Pill tone="info">Sent</Pill>}</div>
                <div className="flex items-center gap-1">
                  {!l.sent && <button className="btn !p-0 w-9 h-9 justify-center press" aria-label={`Less ${l.it?.name_en}`} onClick={() => setQty(l.key, -1)}><Minus size={15} /></button>}
                  <span className="w-7 text-center font-extrabold num">{l.qty}</span>
                  {!l.sent && <button className="btn !p-0 w-9 h-9 justify-center press" aria-label={`More ${l.it?.name_en}`} onClick={() => setQty(l.key, 1)}><Plus size={15} /></button>}
                </div>
                <div className="w-16 text-right font-bold num text-[13.5px]">{inr((l.rate ?? ((l.it?.price ?? 0) + l.vs.reduce((s, v) => s + v.price_delta, 0))) * l.qty)}</div>
              </div>
              {!l.sent && <button className="t-small flex items-center gap-1 mt-1" onClick={() => setNoteFor(l.key)}><StickyNote size={12} />{l.notes ? "Edit note" : "Add note"}</button>}
            </div>
          ))}
        </div>

        {lines.length > 0 && <div className="mt-3 text-[13px] grid gap-1">
          <div className="flex items-center gap-2"><span className="t-small flex-1">Discount %</span>{[0, 5, 10].map((p) => <button key={p} className={`chip !py-1 press ${disc === p ? "on" : ""}`} onClick={() => setDisc(p)}>{p}</button>)}<input className="field !w-16 !py-1 num" type="number" min={0} max={100} value={disc || ""} placeholder="0" onChange={(e) => setDisc(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} aria-label="Discount percent" /></div>
          <Row k="Subtotal" v={priced.subtotal} />
          {priced.discount > 0 && <Row k={`Discount (${disc}%)`} v={-priced.discount} />}
          {priced.packing > 0 && <Row k="Packing" v={priced.packing} />}
          {priced.serviceCharge > 0 && <Row k={<>Service charge <button className="underline t-small" onClick={() => setRemoveSvc(true)}>remove</button></>} v={priced.serviceCharge} />}
          {priced.deliveryCharge > 0 && <Row k="Delivery" v={priced.deliveryCharge} />}
          {priced.billType === "tax_invoice" && <><Row k="CGST" v={priced.cgst} /><Row k="SGST" v={priced.sgst} /></>}
          {Math.abs(priced.roundOff) > 0.004 && <Row k="Round off" v={priced.roundOff} />}
          <div className="flex items-center pt-2 mt-1 border-t border-line"><span className="font-semibold flex-1 text-[15px]">Total to pay</span><span className="t-metric num hl">{inr(priced.total, 2)}</span></div>
        </div>}

        <div className="grid grid-cols-2 gap-2 mt-4">
          <Busy className="btn touch justify-center press" busy={busy} disabled={!unsent || !!noShift || !online} onClick={() => fire(false)}><UtensilsCrossed size={15} />Send to kitchen</Busy>
          <Busy className="btn btn-primary touch justify-center press" busy={busy} disabled={!lines.length || !!noShift} onClick={billAndPay}><Receipt size={15} />Take payment</Busy>
          {orderId && lines.some((l) => l.sent) ? <button className="btn touch justify-center press" disabled={busy || unsent > 0} title={unsent > 0 ? "Send the new items to the kitchen first" : "Keep this order open and start a new one"} onClick={() => { toast("Order kept open. You can find it under Open orders."); reset(); }}><Plus size={15} />New order</button>
          : <button className="btn touch justify-center press" disabled={!lines.length || busy || !online} onClick={hold}><Pause size={15} />Save for later</button>}
          <button className="btn touch justify-center press" disabled={!lines.length && !orderId} onClick={async () => { if (orderId) { const r = await guarded("order.cancel", { orderId, reason: "Cancelled at counter" }, "Cancel this order"); if (!r) return; } reset(); }}>{orderId ? "Cancel order" : "Clear order"}</button>
        </div>
        {openOrders.filter((o) => o.id !== orderId).length > 0 && <div className="mt-3"><div className="t-caption mb-1">OPEN ORDERS (NOT PAID YET)</div><div className="flex flex-wrap gap-2">{openOrders.filter((o) => o.id !== orderId).map((o) => <button key={o.id} className="chip press" onClick={() => openOrder(o.id)}>{o.table_name ? `Table ${o.table_name}` : o.token_no ? `Token ${o.token_no}` : "Order"} · {inr(o.total)} · {o.status === "ready" ? "Ready" : o.status === "served" ? "Served" : o.status === "billed" ? "Bill ready" : "In kitchen"}</button>)}</div></div>}
        {held.length > 0 && <div className="mt-3"><div className="t-caption mb-1">SAVED FOR LATER</div><div className="flex flex-wrap gap-2">{held.map((h) => <button key={h.id} className="chip press" onClick={async () => { await rpc("order.hold", { orderId: h.id, hold: false }); openOrder(h.id); }}>{h.token_no ? `Token ${h.token_no}` : h.table_name} · {inr(h.total)}</button>)}</div></div>}
      </aside>

      {variantFor && <VariantPicker item={variantFor} variants={variantsOf(variantFor.id)} onClose={() => setVariantFor(null)} onAdd={(ids, note) => { add(variantFor, ids, note); setVariantFor(null); }} />}
      {noteFor && <NoteDialog initial={lines.find((l) => l.key === noteFor)?.notes ?? ""} onClose={() => setNoteFor(null)} onSave={(n) => { setLines((ls) => ls.map((l) => (l.key === noteFor ? { ...l, notes: n } : l))); setNoteFor(null); }} />}
      {payOpen && <PayDialog total={orderInfo?.total ?? priced.total} orderId={orderInfo?.bill_no ? orderInfo.id : null} billNo={orderInfo?.bill_no} upiVpa={branch?.upi_vpa ?? null} brand={me.brand?.app_name ?? "MM Bhavan"} online={online}
        creditEnabled={can("collections")} onClose={() => setPayOpen(false)}
        onOffline={async (pays) => {
          const o = payload(); const q = await enqueueOffline(counterId, { ...o, orderId: undefined }, pays);
          const ord = { ...priced, bill_no: q.billNo, billed_at: new Date().toISOString(), created_at: new Date().toISOString(), channel, token_no: null, status: "paid", total: priced.total, cashier_name: me.name, counter_name: counter?.name, table_name: tables.find((x) => x.id === tableId)?.name, bill_type: priced.billType, round_off: priced.roundOff, service_charge: priced.serviceCharge, platform_tax: priced.platformTax, delivery_charge: priced.deliveryCharge, discount_pct: disc };
          setReceipt({ order: ord, items: cartLines.map((l) => ({ name: l.name ?? l.it?.name_en, name_ta: l.it?.name_ta, qty: l.qty, rate: l.rate ?? ((l.it?.price ?? 0) + l.vs.reduce((s, v) => s + v.price_delta, 0)), sac: "9963", notes: l.notes })), payments: pays.map((p: any) => ({ ...p, status: "confirmed" })), branch: { name: branch?.name ?? "", address: branch?.address ?? "", gstin: branch?.gstin ?? null, fssai_no: branch?.fssai_no ?? null, tax_regime: regime }, header: catalog.tenant.bill_header, footer: catalog.tenant.bill_footer, billLangs: branch?.bill_langs ?? "en", brand: me.brand?.app_name, upiVpa: null });
          setPayOpen(false); toast(`Saved offline as ${q.billNo}. It will sync when you are back online.`);
        }}
        onPaid={async (r) => { setPayOpen(false); if (r.order?.status === "paid") { await showReceipt(r.order.id); reset(true); } else { toast("UPI payment is waiting for confirmation. Confirm it in Orders once the money shows in the bank app."); reset(); } }} />}
      {receipt && <ReceiptDialog data={receipt} onClose={() => { setReceipt(null); }} />}
    </div>
  );
}

const Row = ({ k, v }: { k: React.ReactNode; v: number }) => <div className="flex"><span className="t-small flex-1">{k}</span><span className="num font-semibold">{v < 0 ? "-" : ""}{inr(Math.abs(v), 2)}</span></div>;

function VariantPicker({ item, variants, onAdd, onClose }: { item: Item; variants: Variant[]; onAdd: (ids: string[], note: string) => void; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([]); const [note, setNote] = useState("");
  const sizes = variants.filter((v) => !v.is_addon); const addons = variants.filter((v) => v.is_addon);
  const pick = (v: Variant) => setSel((s) => (v.is_addon ? (s.includes(v.id) ? s.filter((x) => x !== v.id) : [...s, v.id]) : [...s.filter((x) => !sizes.some((z) => z.id === x)), v.id]));
  const total = (item.price ?? 0) + variants.filter((v) => sel.includes(v.id)).reduce((s, v) => s + v.price_delta, 0);
  return <Modal title={item.name_en} onClose={onClose} small>
    {sizes.length > 0 && <><div className="lbl">Size</div><div className="flex flex-wrap gap-2 mb-3">{sizes.map((v) => <button key={v.id} className={`chip touch press ${sel.includes(v.id) ? "on" : ""}`} onClick={() => pick(v)}>{v.name_en}{v.price_delta ? ` +${inr(v.price_delta)}` : ""}</button>)}</div></>}
    {addons.length > 0 && <><div className="lbl">Add-ons</div><div className="flex flex-wrap gap-2 mb-3">{addons.map((v) => <button key={v.id} className={`chip touch press ${sel.includes(v.id) ? "on" : ""}`} onClick={() => pick(v)}>{v.name_en} +{inr(v.price_delta)}</button>)}</div></>}
    <label className="lbl" htmlFor="vn">Note for the kitchen</label><input id="vn" className="field mb-4" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Less spicy, no onion" />
    <button className="btn btn-primary w-full justify-center touch" onClick={() => onAdd(sel, note)}>Add for {inr(total)}</button>
  </Modal>;
}
function NoteDialog({ initial, onSave, onClose }: { initial: string; onSave: (n: string) => void; onClose: () => void }) {
  const [n, setN] = useState(initial);
  return <Modal title="Kitchen note" onClose={onClose} small><input className="field mb-4" value={n} maxLength={200} autoFocus onChange={(e) => setN(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onSave(n)} /><div className="flex justify-end gap-2"><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(n)}>Save</button></div></Modal>;
}

type Pay = { mode: "cash" | "upi" | "card" | "wallet" | "credit"; amount: number; tendered?: number; utr?: string; providerRef?: string; creditAccountId?: string };
function PayDialog({ total, orderId, billNo, upiVpa, brand, online, creditEnabled, onClose, onPaid, onOffline }: { total: number; orderId: string | null; billNo?: string; upiVpa: string | null; brand: string; online: boolean; creditEnabled: boolean; onClose: () => void; onPaid: (r: any) => void; onOffline: (pays: Pay[]) => Promise<void> }) {
  const { toast } = useApp();
  const [mode, setMode] = useState<Pay["mode"]>("cash"); const [added, setAdded] = useState<Pay[]>([]);
  const paid = added.reduce((s, p) => s + p.amount, 0); const due = Math.max(0, Math.round((total - paid) * 100) / 100);
  const [amount, setAmount] = useState(String(due)); const [tendered, setTendered] = useState(""); const [ref, setRef] = useState(""); const [acct, setAcct] = useState("");
  const [qr, setQr] = useState(""); const [busy, setBusy] = useState(false); const [accounts, setAccounts] = useState<any[]>([]);
  useEffect(() => { setAmount(String(due)); setTendered(""); setRef(""); }, [due, mode]);
  useEffect(() => { if (mode === "upi" && upiVpa) QRCode.toDataURL(`upi://pay?pa=${upiVpa}&pn=${encodeURIComponent(brand)}&am=${Number(amount || due).toFixed(2)}&cu=INR&tn=${encodeURIComponent(billNo ?? "Bill")}`, { margin: 1, width: 220 }).then(setQr); }, [mode, amount, due, upiVpa, billNo, brand]);
  useEffect(() => { if (mode === "credit" && creditEnabled && online) rpc("collections.credit").then(setAccounts).catch(() => {}); }, [mode, creditEnabled, online]);
  const amt = Number(amount) || 0; const chg = mode === "cash" && Number(tendered) > amt ? Math.round((Number(tendered) - amt) * 100) / 100 : 0;
  function build(): Pay | null {
    if (amt <= 0) { toast("Enter an amount above zero", "err"); return null; }
    if (amt > due + 0.001 && mode !== "cash") { toast(`Only ${inr(due, 2)} is due`, "err"); return null; }
    if (mode === "cash") return { mode, amount: Math.min(amt, due), tendered: Number(tendered) || amt };
    if (mode === "card" && !ref.trim()) { toast("Enter the card slip reference", "err"); return null; }
    if (mode === "wallet" && !ref.trim()) { toast("Enter the wallet reference", "err"); return null; }
    if (mode === "credit" && !acct) { toast("Choose a credit account", "err"); return null; }
    return { mode, amount: amt, utr: mode === "upi" ? ref.trim() || undefined : undefined, providerRef: mode === "card" || mode === "wallet" ? ref.trim() : undefined, creditAccountId: mode === "credit" ? acct : undefined };
  }
  async function finish(list: Pay[]) {
    setBusy(true);
    try {
      if (!orderId) { await onOffline(list); return; }
      const r = await rpc("order.pay", { orderId, payments: list }); onPaid(r);
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  }
  function addPay() { const p = build(); if (!p) return; const list = [...added, p]; const left = Math.round((total - list.reduce((s, x) => s + x.amount, 0)) * 100) / 100; if (left <= 0.001 || p.mode === "upi") finish(list); else setAdded(list); }
  const modes = [{ id: "cash", l: "Cash", i: Banknote }, { id: "upi", l: "UPI", i: Smartphone }, { id: "card", l: "Card", i: CreditCard }, { id: "wallet", l: "Wallet", i: Wallet }, ...(creditEnabled && online ? [{ id: "credit", l: "Credit", i: BookUser }] : [])] as { id: Pay["mode"]; l: string; i: any }[];
  return (
    <Modal title={`Collect ${inr(total, 2)}`} onClose={onClose}>
      {billNo && <p className="t-small mb-3">Bill {billNo}</p>}
      {added.length > 0 && <div className="rounded-xl p-3 mb-3 text-[13px]" style={{ background: "var(--primary-soft)" }}>{added.map((p, i) => <div key={i} className="flex"><span className="flex-1 capitalize">{p.mode}</span><span className="num font-bold">{inr(p.amount, 2)}</span></div>)}<div className="flex font-extrabold pt-1 mt-1 border-t border-line"><span className="flex-1">Still due</span><span className="num">{inr(due, 2)}</span></div></div>}
      <div className="flex flex-wrap gap-2 mb-4">{modes.map((m) => <button key={m.id} className={`chip touch press ${mode === m.id ? "on" : ""}`} onClick={() => setMode(m.id)}><m.i size={16} />{m.l}</button>)}</div>
      <div className="grid gap-3">
        <div><label className="lbl" htmlFor="pa">Amount</label><input id="pa" className="field touch num !text-[18px] !font-extrabold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        {mode === "cash" && <>
          <div className="flex flex-wrap gap-2"><button className="chip touch press" onClick={() => setTendered(String(due))}>Exact</button>{DENOMS.map((d) => <button key={d} className="chip touch press num" onClick={() => setTendered(String((Number(tendered) || 0) + d))}>+{d}</button>)}<button className="chip touch press" onClick={() => setTendered("")}>Clear</button></div>
          <div><label className="lbl" htmlFor="pt">Cash received</label><input id="pt" className="field touch num" inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} /></div>
          {chg > 0 && <div className="rounded-xl px-4 py-3 font-extrabold text-[18px]" style={{ background: "var(--success-soft)", color: "var(--success)" }}>Give back {inr(chg, 2)}</div>}</>}
        {mode === "upi" && <div className="text-center">{upiVpa ? (qr && /* eslint-disable-next-line @next/next/no-img-element */ <img src={qr} alt="UPI payment QR code" width={190} height={190} className="mx-auto rounded-xl border border-line" />) : <p className="t-small">This branch has no UPI ID set up.</p>}<p className="t-small mt-2">Scan with any UPI app. The sale closes once the payment is confirmed.</p><input className="field touch mt-2" placeholder="UTR or reference (optional)" value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
        {(mode === "card" || mode === "wallet") && <div><label className="lbl" htmlFor="pr">{mode === "card" ? "Card slip reference" : "Wallet reference"}</label><input id="pr" className="field touch" value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
        {mode === "credit" && <div><label className="lbl" htmlFor="pc">Credit account</label><select id="pc" className="field touch" value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">Choose account</option>{accounts.filter((a) => a.approved_by).map((a) => <option key={a.id} value={a.id}>{a.name} · available {inr(a.available ?? a.credit_limit)}</option>)}</select></div>}
      </div>
      <div className="flex justify-end gap-2 mt-5"><button className="btn touch" onClick={onClose}>Back</button><Busy busy={busy} className="btn btn-primary touch" onClick={addPay}><CheckCircle2 size={16} />{mode === "upi" ? "Send for confirmation" : amt >= due ? "Complete payment" : "Add payment"}</Busy></div>
    </Modal>
  );
}

function ReceiptDialog({ data, onClose }: { data: ReceiptData; onClose: () => void }) {
  const { toast } = useApp();
  const [mm, setMm] = useState<58 | 80>(() => (typeof localStorage !== "undefined" && localStorage.getItem("mm_paper") === "58" ? 58 : 80));
  const [url, setUrl] = useState("");
  useEffect(() => { localStorage.setItem("mm_paper", String(mm)); drawReceipt(data, mm === 58 ? 384 : 576).then((c) => setUrl(c.toDataURL())); }, [data, mm]);
  async function printIt() { const c = await drawReceipt(data, mm === 58 ? 384 : 576); if (!printCanvas(c, mm)) toast("Allow pop-ups to print", "err"); }
  async function thermal() { const c = await drawReceipt(data, mm === 58 ? 384 : 576); const ok = await sendToPrinter(toEscPos(c)); toast(ok ? "Sent to printer" : "No printer connected. Use Print instead.", ok ? "ok" : "err"); }
  return <Modal title={`Bill ${data.order.bill_no ?? ""}`} onClose={onClose}>
    <div className="flex gap-2 mb-3">{[80, 58].map((m) => <button key={m} className={`chip press ${mm === m ? "on" : ""}`} onClick={() => setMm(m as 58 | 80)}>{m} mm</button>)}<span className="flex-1" /><button className="btn press" onClick={thermal}><Printer size={15} />Thermal printer</button><button className="btn btn-primary press" onClick={printIt}><Printer size={15} />Print</button></div>
    <div className="bg-alt rounded-2xl p-3 max-h-[60vh] overflow-auto grid place-items-start justify-center">{url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={url} alt="Bill preview" style={{ width: mm === 58 ? 300 : 420, background: "#fff", boxShadow: "0 4px 18px rgba(0,0,0,.15)" }} />}</div>
    <div className="flex justify-end mt-4"><button className="btn btn-primary touch" onClick={onClose}>New order</button></div>
  </Modal>;
}
