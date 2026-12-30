"use client";
import { useMemo, useState } from "react";
import { Plus, Trash2, History } from "lucide-react";
import { inr, rpc, useLoad, dt } from "@/lib/api";
import Dish from "@/components/Dish";
import { Busy, DataTable, FormDialog, Loading, Modal, Pill, Seg, Stat, useApp, useAct, opts } from "@/components/kit";
import { PageHeader } from "@/components/ui";


export default function MenuPage() {
  const { branchId, can, toast } = useApp();
  const [tab, setTab] = useState<"items" | "price" | "recipes" | "pick" | "reports">("items"); const [q, setQ] = useState("");
  const items = useLoad<any[]>(branchId ? "menu.list" : null, { branchId }, [branchId]);
  const cats = useLoad<any[]>("menu.categories", {}, []);
  const lists = useLoad<any[]>(tab === "price" ? "menu.priceLists" : null, {}, [tab]);
  const rep = useLoad<any>(tab === "reports" ? "menu.reports" : null, { branchId }, [tab, branchId]);
  const [dlg, setDlg] = useState<any>(null); const { run } = useAct();
  const E = can("menu", "E"), F = can("menu", "F");
  const shown = useMemo(() => (items.data ?? []).filter((i) => !q || `${i.name_en} ${i.name_ta ?? ""} ${i.short_code}`.toLowerCase().includes(q.toLowerCase())), [items.data, q]);
  if (!items.data) return <Loading error={items.error} retry={items.reload} />;
  const toggle = (i: any) => run(async () => { await rpc("menu.availability", { branchId, itemId: i.id, available: !i.available }); await items.reload(); }, i.available ? `${i.name_en} marked out of stock. Platforms update within a minute.` : `${i.name_en} is available again`);
  const secs = useLoad<{ id: string; label: string }[]>("menu.stations", {}, []);
  const itemForm = (i?: any) => ({ ...(i ?? { veg: true, station: "meals", taxRate: 5, sac: "9963", prepSecs: 480 }), shortCode: i?.short_code, nameEn: i?.name_en, nameTa: i?.name_ta, nameHi: i?.name_hi, categoryId: i?.category_id, taxRate: i?.tax_rate ?? 5, prepSecs: i?.prep_secs ?? 480, packingCharge: i?.packing_charge, serveFrom: i?.serve_from, serveTo: i?.serve_to, allergens: (i?.allergens ?? []).join(", ") });
  return (
    <>
      <PageHeader title="Menu and Recipes" sub="Items, prices, availability and the recipe behind each dish." actions={E && <button className="btn btn-primary" onClick={() => setDlg({ k: "item" })}><Plus size={15} />New item</button>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "items", label: "Items" }, { id: "price", label: "Prices" }, { id: "recipes", label: "Recipes and cost" }, { id: "pick", label: "Today's pick" }, { id: "reports", label: "Menu engineering" }]} />
      {tab !== "reports" && <input className="field !w-72 mb-4" placeholder="Search item, Tamil name or code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search menu" />}

      {tab === "items" && <DataTable rows={shown} empty="No items match." cols={[
        { key: "photo", label: "", render: (i: any) => <Dish src={i.photo} name={i.name_en} code={i.short_code} className="w-12 h-12 rounded-xl text-[13px]" /> },
        { key: "name_en", label: "Item", render: (i: any) => <div><div className="font-bold">{i.name_en} {i.approved === false && <Pill tone="warning">Awaiting approval</Pill>}</div><div className="ta t-small">{i.name_ta}</div></div> },
        { key: "short_code", label: "Code" }, { key: "category", label: "Category" }, { key: "station", label: "Station" },
        { key: "price", label: "Price", right: true, render: (i: any) => (i.price != null ? inr(i.price) : <Pill tone="danger">No price</Pill>) },
        { key: "tax_rate", label: "GST", right: true, render: (i: any) => `${i.tax_rate}%` },
        { key: "available", label: "In stock", render: (i: any) => <button className={`btn !py-1 ${i.available ? "" : "btn-danger"}`} disabled={!E} onClick={() => toggle(i)} aria-pressed={i.available}>{i.available ? "Available" : "Out of stock"}</button> },
        { key: "x", label: "", render: (i: any) => <span className="flex gap-2">{F && <button className="btn !py-1" onClick={() => setDlg({ k: "item", i })}>Edit</button>}{i.approved === false && can("menu", "F") && <button className="btn btn-primary !py-1" onClick={() => run(async () => { await rpc("menu.approveLocal", { id: i.id }); await items.reload(); }, "Item approved")}>Approve</button>}</span> }]} />}

      {tab === "price" && <DataTable rows={shown} empty="No items." cols={[{ key: "name_en", label: "Item" }, { key: "price", label: "Current", right: true, render: (i: any) => (i.price != null ? inr(i.price) : "None") },
        { key: "upcoming", label: "Scheduled", render: (i: any) => (i.upcoming ?? []).map((u: any) => <div key={u.from} className="t-small">{inr(u.price)} from {dt(u.from)}</div>) },
        { key: "x", label: "", render: (i: any) => <span className="flex gap-2">{F && <button className="btn !py-1" onClick={() => setDlg({ k: "price", i })}>Change price</button>}<button className="btn !py-1" onClick={() => setDlg({ k: "history", i })}><History size={13} />History</button></span> }]} />}

      {tab === "recipes" && <DataTable rows={shown} empty="No items." cols={[{ key: "name_en", label: "Item" }, { key: "price", label: "Price", right: true, render: (i: any) => (i.price != null ? inr(i.price) : "") },
        { key: "cost", label: "Plate cost", right: true, render: (i: any) => (i.cost != null ? inr(i.cost, 2) : <Pill tone="warning">No recipe</Pill>) },
        { key: "foodCostPct", label: "Food cost", right: true, render: (i: any) => (i.foodCostPct != null ? <span style={{ color: i.foodCostPct > 40 ? "var(--danger)" : undefined, fontWeight: 700 }}>{i.foodCostPct}%</span> : "") },
        { key: "x", label: "", render: (i: any) => <button className="btn !py-1" onClick={() => setDlg({ k: "recipe", i })}>{i.recipe_id ? "View or revise" : "Add recipe"}</button> }]} />}

      {tab === "pick" && <div className="card p-5 max-w-xl"><h2 className="t-h2 mb-1">Today's pick</h2><p className="t-small mb-3">One dish is featured at the top of billing with its own price. Choosing a new one replaces the old.</p>
        {can("dashboard", "F") ? <button className="btn btn-primary" onClick={() => setDlg({ k: "pick" })}>Set today's pick</button> : <p className="t-small">Needs head office or owner rights.</p>}</div>}

      {tab === "reports" && (rep.data ? <>
        <h2 className="t-h3 mb-2">Sales and margin by item</h2>
        <DataTable rows={rep.data.engineering} empty="No paid orders yet." cols={[{ key: "name", label: "Item" }, { key: "sold", label: "Sold", right: true }, { key: "revenue", label: "Revenue", right: true, render: (r: any) => inr(r.revenue) }, { key: "margin", label: "Margin", right: true, render: (r: any) => inr(r.margin) }]} />
        <h2 className="t-h3 mt-5 mb-2">Recent price changes</h2>
        <DataTable rows={rep.data.priceChanges} empty="None." cols={[{ key: "item", label: "Item" }, { key: "price", label: "Price", right: true, render: (r: any) => inr(r.price) }, { key: "effective_from", label: "Effective", render: (r: any) => dt(r.effective_from) }]} /></> : <Loading error={rep.error} />)}

      {dlg?.k === "item" && <FormDialog title={dlg.i ? `Edit ${dlg.i.name_en}` : "New item"} wide initial={itemForm(dlg.i)} onClose={() => setDlg(null)} fields={[
        { key: "nameEn", label: "Name in English", required: true, half: true }, { key: "shortCode", label: "Short code", required: true, half: true, hint: "Typed at the counter, for example MD" },
        { key: "nameTa", label: "Name in Tamil", half: true }, { key: "nameHi", label: "Name in Hindi", half: true },
        { key: "categoryId", label: "Category", type: "select", options: opts(cats.data, "id", "name_en"), half: true }, { key: "station", label: "Kitchen section", hint: `Which kitchen section makes it. Existing: ${(secs.data ?? []).map((x) => x.id).join(", ") || "none yet"}. Type a new name to add one. Use "none" for items that need no cooking.`, half: true },
        { key: "taxRate", label: "GST percent", type: "number", min: 0, max: 28, half: true }, { key: "sac", label: "Tax code (HSN)", half: true }, { key: "prepSecs", label: "Preparation seconds", type: "number", min: 30, half: true }, { key: "packingCharge", label: "Packing charge", type: "number", min: 0, half: true },
        { key: "serveFrom", label: "Served from", type: "time", half: true }, { key: "serveTo", label: "Served until", type: "time", half: true },
        { key: "photo", label: "Photo", type: "photo" }, { key: "allergens", label: "Allergens (comma separated)" }, { key: "veg", label: "Vegetarian", type: "checkbox" }, { key: "jain", label: "Jain option", type: "checkbox" }]}
        onSubmit={async (v) => { const r = await rpc("menu.saveItem", { ...v, id: dlg.i?.id, serveFrom: v.serveFrom || null, serveTo: v.serveTo || null, allergens: v.allergens ? String(v.allergens).split(",").map((x: string) => x.trim()).filter(Boolean) : [] }); await items.reload(); toast(dlg.i ? "Item updated" : "Item added. Set its price next."); return r; }} />}
      {dlg?.k === "price" && <FormDialog title={`Price for ${dlg.i.name_en}`} submit="Publish" initial={{ priceListId: lists.data?.[0]?.id, price: dlg.i.price }} onClose={() => setDlg(null)} fields={[
        { key: "priceListId", label: "Price list", type: "select", required: true, options: opts(lists.data) }, { key: "price", label: "New price", type: "number", min: 0, required: true, half: true }, { key: "effectiveFrom", label: "Starts at", type: "datetime", required: true, half: true, hint: "Open bills keep the old price." }]}
        onSubmit={async (v) => { await rpc("menu.publishPrice", { itemId: dlg.i.id, ...v, effectiveFrom: new Date(v.effectiveFrom).toISOString() }); await items.reload(); toast("Price scheduled"); }} />}
      {dlg?.k === "history" && <PriceHistory item={dlg.i} onClose={() => setDlg(null)} />}
      {dlg?.k === "recipe" && <RecipeEditor item={dlg.i} canEdit={F} onClose={() => setDlg(null)} onSaved={items.reload} />}
      {dlg?.k === "pick" && <FormDialog title="Today's pick" initial={{ price: 180 }} onClose={() => setDlg(null)} fields={[{ key: "itemId", label: "Dish", type: "select", required: true, options: opts(items.data, "id", "name_en") }, { key: "price", label: "Price", type: "number", min: 0, required: true, half: true }, { key: "serveUntil", label: "Serve until", type: "time", half: true }]} onSubmit={async (v) => { await rpc("menu.pick", { ...v, serveUntil: v.serveUntil || undefined }); toast("Today's pick is live at the counter"); }} />}
    </>
  );
}

function PriceHistory({ item, onClose }: { item: any; onClose: () => void }) {
  const h = useLoad<any[]>("menu.priceHistory", { itemId: item.id }, [item.id]);
  return <Modal title={`Price history · ${item.name_en}`} onClose={onClose}>{h.data ? <DataTable dense rows={h.data} empty="No price published." cols={[{ key: "list", label: "Price list" }, { key: "price", label: "Price", right: true, render: (r: any) => inr(r.price) }, { key: "effective_from", label: "From", render: (r: any) => dt(r.effective_from) }, { key: "by", label: "By" }]} /> : <Loading />}</Modal>;
}

function RecipeEditor({ item, canEdit, onClose, onSaved }: { item: any; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp(); const mats = useLoad<any[]>("inventory.materials", {}, []); const rec = useLoad<any[]>("menu.recipe", { itemId: item.id }, [item.id]);
  const [lines, setLines] = useState<{ materialId: string; qty: string }[] | null>(null); const [yq, setYq] = useState("1"); const [w, setW] = useState("0"); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const cur = rec.data?.[0];
  const form = lines ?? (cur ? cur.lines.map((l: any) => ({ materialId: l.material_id, qty: String(l.qty) })) : []);
  const edit = (f: (l: { materialId: string; qty: string }[]) => void) => { const c = form.map((x: any) => ({ ...x })); f(c); setLines(c); };
  const cost = form.reduce((t: number, l: any) => t + (Number(l.qty) || 0) * (mats.data?.find((m) => m.id === l.materialId)?.last_cost ?? 0), 0);
  const save = async () => { setErr(""); setBusy(true); try { await rpc("menu.saveRecipe", { itemId: item.id, lines: form.map((l: any) => ({ materialId: l.materialId, qty: Number(l.qty) })), yieldQty: Number(yq) || 1, wastagePct: Number(w) || 0 }); toast("New recipe version saved. Old bills keep their old recipe."); onSaved(); onClose(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return <Modal title={`Recipe · ${item.name_en}`} onClose={onClose} wide>
    {!rec.data || !mats.data ? <Loading error={rec.error} /> : <>
      <p className="t-small mb-3">{cur ? `Version ${cur.version}, effective ${dt(cur.effective_from)}. Saving creates version ${cur.version + 1}.` : "No recipe yet. Stock is deducted from these quantities each time the dish is sold."}</p>
      <div className="grid gap-2">{form.map((l: any, i: number) => <div key={i} className="flex gap-2 items-center"><select className="field flex-1" value={l.materialId} onChange={(e) => edit((c) => (c[i].materialId = e.target.value))} aria-label="Ingredient" disabled={!canEdit}><option value="">Choose ingredient</option>{mats.data!.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}</select>
        <input className="field !w-28" type="number" min="0" step="any" inputMode="decimal" value={l.qty} onChange={(e) => edit((c) => (c[i].qty = e.target.value))} aria-label="Quantity" disabled={!canEdit} />
        {canEdit && <button className="btn !px-3" aria-label="Remove ingredient" onClick={() => edit((c) => c.splice(i, 1))}><Trash2 size={15} /></button>}</div>)}</div>
      {canEdit && <button className="btn mt-3" onClick={() => edit((c) => c.push({ materialId: "", qty: "" }))}><Plus size={15} />Add ingredient</button>}
      <div className="flex flex-wrap gap-3 mt-4"><Stat label="INGREDIENT COST AT LAST PRICE" value={inr(cost, 2)} /><div><label className="lbl">Plates per batch</label><input className="field !w-28" type="number" min="1" value={yq} onChange={(e) => setYq(e.target.value)} disabled={!canEdit} /></div><div><label className="lbl">Wastage percent</label><input className="field !w-28" type="number" min="0" max="50" value={w} onChange={(e) => setW(e.target.value)} disabled={!canEdit} /></div></div>
      {err && <p role="alert" className="text-[13px] mt-3" style={{ color: "var(--danger)" }}>{err}</p>}
      {canEdit && <div className="flex justify-end gap-2 mt-5"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={save} disabled={!form.length || form.some((l: any) => !l.materialId || !(Number(l.qty) > 0))}>Save new version</Busy></div>}
      {rec.data.length > 1 && <details className="mt-4"><summary className="t-small cursor-pointer">Earlier versions</summary>{rec.data.slice(1).map((r: any) => <div key={r.id} className="t-small py-1">Version {r.version}, from {dt(r.effective_from)}: {r.lines.map((l: any) => `${l.name} ${l.qty}${l.unit}`).join(", ")}</div>)}</details>}
    </>}</Modal>;
}
