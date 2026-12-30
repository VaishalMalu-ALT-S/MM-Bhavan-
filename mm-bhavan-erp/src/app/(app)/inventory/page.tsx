"use client";
import { useMemo, useState } from "react";
import { AlertTriangle, ClipboardCheck, Plus, Trash2, Truck } from "lucide-react";
import { inr, rpc, useLoad, dt } from "@/lib/api";
import { Busy, Confirm, DataTable, FormDialog, Loading, Modal, Pill, Seg, Stat, Status, useApp, useAct, opts } from "@/components/kit";
import { PageHeader } from "@/components/ui";

const REASONS = [["spoiled", "Spoiled"], ["over_cooked", "Over cooked"], ["cancelled_after_cooking", "Order cancelled after cooking"], ["staff_meal", "Staff meal"], ["expired", "Expired"], ["spillage", "Spillage"]];
type Line = { materialId: string; qty: string };

export default function Inventory() {
  const { branchId, can, toast, guarded } = useApp();
  const [tab, setTab] = useState<"stock" | "low" | "transfers" | "counts" | "materials" | "reports">("stock");
  const stores = useLoad<any[]>(branchId ? "inventory.stores" : null, { branchId }, [branchId]);
  const mats = useLoad<any[]>("inventory.materials", {}, []);
  const stock = useLoad<any[]>(tab === "stock" && branchId ? "inventory.stock" : null, { branchId }, [tab, branchId]);
  const low = useLoad<any[]>(tab === "low" ? "inventory.low" : null, { branchId }, [tab, branchId]);
  const trs = useLoad<any[]>(tab === "transfers" ? "inventory.transfers" : null, { branchId }, [tab, branchId]);
  const cnts = useLoad<any[]>(tab === "counts" ? "inventory.counts" : null, { branchId }, [tab, branchId]);
  const rep = useLoad<any>(tab === "reports" ? "inventory.reports" : null, { branchId }, [tab, branchId]);
  const [dlg, setDlg] = useState<any>(null); const E = can("inventory", "E"), A = can("inventory", "A"); const { run } = useAct();
  const myStores = stores.data ?? [];
  const main = myStores.find((s) => s.kind === "main"), kitchen = myStores.find((s) => s.kind === "kitchen");
  const reloadAll = () => { stock.reload(); low.reload(); trs.reload(); cnts.reload(); };
  const flagged = (stock.data ?? []).filter((r) => r.flag !== "ok").length;
  return (
    <>
      <PageHeader title="Inventory" sub="Stock by store. Sales deduct stock from the recipe; counts and wastage adjust it." actions={E && <>
        <button className="btn" onClick={() => setDlg({ k: "issue" })}>Issue to kitchen</button><button className="btn" onClick={() => setDlg({ k: "waste" })}>Record wastage</button><button className="btn" onClick={() => setDlg({ k: "transfer" })}><Truck size={15} />Transfer</button><button className="btn btn-primary" onClick={() => setDlg({ k: "count" })}><ClipboardCheck size={15} />Count stock</button></>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "stock", label: "Stock on hand" }, { id: "low", label: "Running low list" }, { id: "transfers", label: "Transfers" }, { id: "counts", label: "Stock counts" }, { id: "materials", label: "Materials" }, { id: "reports", label: "Reports" }]} />

      {tab === "stock" && (stock.data ? <>
        <div className="flex flex-wrap gap-3 mb-4"><Stat label="MATERIALS" value={String(stock.data.length)} /><Stat label="NEEDS ATTENTION" value={String(flagged)} tone={flagged ? "warning" : "success"} /><Stat label="STOCK VALUE" value={inr(stock.data.reduce((t, r) => t + r.value, 0))} /></div>
        <DataTable rows={stock.data} empty="No stock recorded. Receive goods against a purchase order to begin." cols={[{ key: "name", label: "Material" }, { key: "store", label: "Store" }, { key: "qty", label: "On hand", right: true, render: (r: any) => <b style={{ color: r.flag === "negative" ? "var(--danger)" : undefined }}>{r.qty} {r.unit}</b> },
          { key: "reorder_level", label: "Order again at", right: true, render: (r: any) => (E ? <button className="underline" onClick={() => setDlg({ k: "levels", r })}>{r.reorder_level} {r.unit}</button> : `${r.reorder_level} ${r.unit}`) }, { key: "avg_cost", label: "Average cost", right: true, render: (r: any) => inr(r.avg_cost, 2) }, { key: "value", label: "Value", right: true, render: (r: any) => inr(r.value) },
          { key: "flag", label: "", render: (r: any) => (r.flag === "ok" ? "" : <Pill tone={r.flag === "negative" ? "danger" : "warning"}>{r.flag === "negative" ? "Negative, check recipe or count" : "Low"}</Pill>) }]} /></> : <Loading error={stock.error} retry={stock.reload} />)}

      {tab === "low" && (low.data ? <DataTable rows={low.data} empty="Everything is above its reorder level." cols={[{ key: "branch", label: "Branch" }, { key: "name", label: "Material" }, { key: "qty", label: "On hand", right: true, render: (r: any) => `${r.qty} ${r.unit}` }, { key: "reorder_level", label: "Order again at", right: true }, { key: "suggested", label: "Suggested order", right: true, render: (r: any) => <b>{r.suggested} {r.unit}</b> }]} /> : <Loading error={low.error} />)}

      {tab === "transfers" && (trs.data ? <DataTable rows={trs.data} empty="No transfers." cols={[{ key: "no", label: "Challan" }, { key: "from_name", label: "From" }, { key: "to_name", label: "To" }, { key: "lines", label: "Items", render: (r: any) => (r.lines ?? []).map((l: any) => `${l.material} ${l.sent}${l.unit}`).join(", ") }, { key: "sent_at", label: "Sent", render: (r: any) => dt(r.sent_at) }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> },
        { key: "x", label: "", render: (r: any) => (r.status === "in_transit" && E ? <button className="btn btn-primary !py-1" onClick={() => setDlg({ k: "receive", t: r })}>Receive</button> : null) }]} /> : <Loading error={trs.error} />)}

      {tab === "counts" && (cnts.data ? <DataTable rows={cnts.data} empty="No counts yet." cols={[{ key: "count_date", label: "Date", render: (r: any) => dt(r.created_at ?? r.count_date) }, { key: "store", label: "Store" }, { key: "kind", label: "Type" }, { key: "counted_by_name", label: "Counted by" }, { key: "lines", label: "Variances", render: (r: any) => { const v = (r.lines ?? []).filter((l: any) => Math.abs(l.variance) > 0.0001); return v.length ? v.map((l: any) => `${l.name} ${l.variance > 0 ? "short" : "over"} ${Math.abs(l.variance)}${l.unit}`).join(", ") : "No variance"; } }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> },
        { key: "x", label: "", render: (r: any) => (r.status === "pending" && A ? <button className="btn btn-primary !py-1" onClick={() => setDlg({ k: "approve", c: r })}>Review</button> : null) }]} /> : <Loading error={cnts.error} />)}

      {tab === "materials" && (mats.data ? <>{E && <button className="btn btn-primary mb-3" onClick={() => setDlg({ k: "material" })}><Plus size={15} />New material</button>}<DataTable rows={mats.data} onRow={E ? (r) => setDlg({ k: "material", m: r }) : undefined} actions={E ? [{ label: "Edit", onClick: (r: any) => setDlg({ k: "material", m: r }) }, { label: "Remove", danger: true, onClick: (r: any) => setDlg({ k: "matDel", m: r }) }] : undefined} cols={[{ key: "name", label: "Material" }, { key: "unit", label: "Unit" }, { key: "purchase_unit", label: "Bought in", render: (r: any) => (r.purchase_unit ? `${r.purchase_unit} (${r.purchase_factor} ${r.unit})` : "") }, { key: "last_cost", label: "Last cost", right: true, render: (r: any) => inr(r.last_cost, 2) }, { key: "flags", label: "", render: (r: any) => <>{r.perishable && <Pill tone="warning">Perishable</Pill>}{r.semi_finished && <Pill>Semi finished</Pill>}{r.brand_critical && <Pill tone="accent">Brand critical</Pill>}</> }]} /></> : <Loading />)}

      {tab === "reports" && (rep.data ? <div className="grid gap-5">
        <div className="flex flex-wrap gap-3"><Stat label="FOOD COST TODAY" value={rep.data.foodCost.sales ? `${Math.round((rep.data.foodCost.cost / rep.data.foodCost.sales) * 1000) / 10}%` : "No sales"} sub={`${inr(rep.data.foodCost.cost)} on ${inr(rep.data.foodCost.sales)} sales`} /></div>
        <section><h2 className="t-h3 mb-2">Consumption, last 7 days</h2><DataTable rows={rep.data.consumption} empty="No consumption recorded." cols={[{ key: "name", label: "Material" }, { key: "qty", label: "Used", right: true, render: (r: any) => `${r.qty} ${r.unit}` }]} /></section>
        <section><h2 className="t-h3 mb-2">Wastage, last 30 days</h2><DataTable rows={rep.data.wastage} empty="No wastage recorded." cols={[{ key: "name", label: "Material" }, { key: "reason", label: "Reason", render: (r: any) => String(r.reason).replace(/_/g, " ") }, { key: "qty", label: "Quantity", right: true }, { key: "value", label: "Value", right: true, render: (r: any) => inr(r.value, 2) }]} /></section>
        <section><h2 className="t-h3 mb-2">Expiring within 7 days</h2><DataTable rows={rep.data.nearExpiry} empty="Nothing near expiry." cols={[{ key: "name", label: "Material" }, { key: "batch_no", label: "Cooking batch" }, { key: "qty", label: "Quantity", right: true }, { key: "expiry", label: "Expires" }]} /></section></div> : <Loading error={rep.error} />)}

      {dlg?.k === "levels" && <FormDialog title={`Levels for ${dlg.r.name}`} initial={{ reorder: dlg.r.reorder_level, par: dlg.r.par_level }} onClose={() => setDlg(null)} fields={[{ key: "reorder", label: `Order again at (${dlg.r.unit})`, type: "number", min: 0, required: true, half: true }, { key: "par", label: `Order up to (${dlg.r.unit})`, type: "number", min: 0, required: true, half: true }]} onSubmit={async (v) => { await rpc("inventory.setLevels", { storeId: dlg.r.store_id, materialId: dlg.r.material_id, ...v }); stock.reload(); }} />}
      {dlg?.k === "matDel" && <Confirm title={`Remove ${dlg.m.name}?`} text="This works only if the material was never used in a recipe, stock, purchase or count. Otherwise it stays so your history keeps its meaning." ok="Remove material" danger onClose={() => setDlg(null)} onYes={async () => { await rpc("inventory.deleteMaterial", { id: dlg.m.id }); mats.reload(); }} />}
      {dlg?.k === "material" && <FormDialog title={dlg.m ? `Edit ${dlg.m.name}` : "New material"} initial={dlg.m ? { name: dlg.m.name, unit: dlg.m.unit, purchaseUnit: dlg.m.purchase_unit, purchaseFactor: dlg.m.purchase_factor, lastCost: dlg.m.last_cost, perishable: dlg.m.perishable, semiFinished: dlg.m.semi_finished, brandCritical: dlg.m.brand_critical } : { purchaseFactor: 1 }} onClose={() => setDlg(null)} fields={[{ key: "name", label: "Name", required: true }, { key: "unit", label: "Stock unit", required: true, half: true, hint: "kg, l, pc" }, { key: "lastCost", label: "Cost per stock unit", type: "number", min: 0, half: true }, { key: "purchaseUnit", label: "Bought in", half: true, hint: "bag, can, case" }, { key: "purchaseFactor", label: "Stock units per purchase unit", type: "number", min: 0.0001, step: 0.0001, half: true }, { key: "perishable", label: "Perishable", type: "checkbox" }, { key: "semiFinished", label: "Semi finished (made in house)", type: "checkbox" }, { key: "brandCritical", label: "Brand critical (franchise must buy from head office)", type: "checkbox" }]} onSubmit={async (v) => { await rpc("inventory.saveMaterial", { id: dlg.m?.id, ...v }); mats.reload(); toast("Material saved"); }} />}
      {dlg?.k === "waste" && <FormDialog title="Record wastage" onClose={() => setDlg(null)} fields={[{ key: "storeId", label: "Store", type: "select", required: true, options: opts(myStores) }, { key: "materialId", label: "Material", type: "select", required: true, options: opts(mats.data) }, { key: "qty", label: "Quantity", type: "number", min: 0.001, step: 0.001, required: true, half: true }, { key: "reason", label: "Reason", type: "select", required: true, half: true, options: REASONS.map(([v, l]) => ({ v, l })) }, { key: "note", label: "Note" }]} initial={{ storeId: kitchen?.id ?? main?.id }} onSubmit={async (v) => { await rpc("inventory.wastage", v); reloadAll(); toast("Wastage recorded"); }} />}
      {dlg?.k === "issue" && <LinesDialog title="Issue to kitchen" submit="Issue" mats={mats.data ?? []} head={<div className="grid grid-cols-2 gap-3"><div className="text-[13px]"><span className="lbl">From</span>{main?.name ?? "Main store"}</div><div className="text-[13px]"><span className="lbl">To</span>{kitchen?.name ?? "Kitchen"}</div></div>} onClose={() => setDlg(null)} onSubmit={async (lines) => { if (!main || !kitchen) throw new Error("This branch needs a main store and a kitchen store"); await rpc("inventory.issue", { fromStoreId: main.id, toStoreId: kitchen.id, lines }); reloadAll(); toast("Issued to the kitchen"); }} />}
      {dlg?.k === "transfer" && <TransferDialog stores={myStores} mats={mats.data ?? []} onClose={() => setDlg(null)} onDone={() => { reloadAll(); toast("Transfer sent"); }} />}
      {dlg?.k === "receive" && <ReceiveDialog t={dlg.t} onClose={() => setDlg(null)} onDone={() => { trs.reload(); toast("Transfer received"); }} />}
      {dlg?.k === "count" && <CountDialog stores={myStores} onClose={() => setDlg(null)} onDone={() => { setTab("counts"); cnts.reload(); toast("Count submitted for manager approval. Stock changes after approval."); }} />}
      {dlg?.k === "approve" && <Modal title="Review stock count" onClose={() => setDlg(null)} wide>
        <DataTable dense rows={dlg.c.lines} cols={[{ key: "name", label: "Material" }, { key: "expected", label: "Expected", right: true }, { key: "counted", label: "Counted", right: true }, { key: "variance", label: "Difference", right: true, render: (l: any) => <span style={{ color: Math.abs(l.variance) > 0.0001 ? "var(--danger)" : undefined }}>{l.variance} {l.unit}</span> }, { key: "value", label: "Value", right: true, render: (l: any) => inr(l.value, 2) }]} />
        <ApproveBar onReject={async (reason) => { await rpc("inventory.approveCount", { countId: dlg.c.id, reason, reject: true }); cnts.reload(); setDlg(null); }} onApprove={async (reason) => { const r = await guarded("inventory.approveCount", { countId: dlg.c.id, reason }, "Adjusting stock after a count"); if (!r) return; cnts.reload(); setDlg(null); toast("Count approved and stock adjusted"); }} /></Modal>}
    </>
  );
}

function ApproveBar({ onApprove, onReject }: { onApprove: (reason: string) => Promise<any>; onReject: (reason: string) => Promise<any> }) {
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const go = async (f: (r: string) => Promise<any>) => { setErr(""); setBusy(true); try { await f(reason); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return <div className="mt-4"><label className="lbl" htmlFor="why">Reason for the variance (required)</label><input id="why" className="field" value={reason} onChange={(e) => setReason(e.target.value)} />{err && <p role="alert" className="text-[13px] mt-2" style={{ color: "var(--danger)" }}>{err}</p>}
    <div className="flex justify-end gap-2 mt-4"><Busy busy={busy} className="btn" onClick={() => go(onReject)} disabled={reason.trim().length < 3}>Reject count</Busy><Busy busy={busy} onClick={() => go(onApprove)} disabled={reason.trim().length < 3}>Approve and adjust stock</Busy></div></div>;
}

function LineEditor({ mats, lines, setLines }: { mats: any[]; lines: Line[]; setLines: (l: Line[]) => void }) {
  const set = (i: number, p: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return <div className="grid gap-2 mt-3">{lines.map((l, i) => <div key={i} className="flex gap-2"><select className="field flex-1" value={l.materialId} onChange={(e) => set(i, { materialId: e.target.value })} aria-label="Material"><option value="">Choose material</option>{mats.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}</select><input className="field !w-28" type="number" min="0" step="any" inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Quantity" />{lines.length > 1 && <button className="btn !px-3" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} /></button>}</div>)}
    <button className="btn w-fit" onClick={() => setLines([...lines, { materialId: "", qty: "" }])}><Plus size={15} />Add line</button></div>;
}
function useLines() { return useState<Line[]>([{ materialId: "", qty: "" }]); }
const clean = (ls: Line[]) => { const x = ls.filter((l) => l.materialId || l.qty); if (!x.length || x.some((l) => !l.materialId || !(Number(l.qty) > 0))) throw new Error("Each line needs a material and a quantity above zero"); return x.map((l) => ({ materialId: l.materialId, qty: Number(l.qty) })); };

function LinesDialog({ title, submit, mats, head, onClose, onSubmit }: { title: string; submit: string; mats: any[]; head?: React.ReactNode; onClose: () => void; onSubmit: (l: { materialId: string; qty: number }[]) => Promise<any> }) {
  const [lines, setLines] = useLines(); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  return <Modal title={title} onClose={onClose}>{head}<LineEditor mats={mats} lines={lines} setLines={setLines} />{err && <p role="alert" className="text-[13px] mt-3" style={{ color: "var(--danger)" }}>{err}</p>}
    <div className="flex justify-end gap-2 mt-5"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={async () => { setErr(""); setBusy(true); try { await onSubmit(clean(lines)); onClose(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }}>{submit}</Busy></div></Modal>;
}

function TransferDialog({ stores, mats, onClose, onDone }: { stores: any[]; mats: any[]; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(stores[0]?.id ?? ""); const [to, setTo] = useState(""); const [challan, setChallan] = useState("");
  const all = useLoad<any[]>("inventory.stores", {}, []);
  const list = all.data ?? stores;
  return <LinesDialog title="Transfer stock" submit="Send" mats={mats} onClose={onClose} onSubmit={async (lines) => { if (!from || !to) throw new Error("Choose both stores"); await rpc("inventory.transfer", { fromStoreId: from, toStoreId: to, lines, challan: challan || undefined }); onDone(); }}
    head={<div className="grid grid-cols-2 gap-3"><div><label className="lbl">From</label><select className="field" value={from} onChange={(e) => setFrom(e.target.value)}>{list.map((s) => <option key={s.id} value={s.id}>{s.branch} · {s.name}</option>)}</select></div><div><label className="lbl">To</label><select className="field" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose store</option>{list.filter((s) => s.id !== from).map((s) => <option key={s.id} value={s.id}>{s.branch} · {s.name}</option>)}</select></div></div>} />;
}

function ReceiveDialog({ t, onClose, onDone }: { t: any; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState<Record<string, string>>(Object.fromEntries((t.lines ?? []).map((l: any) => [l.materialId, String(l.sent)]))); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  return <Modal title={`Receive ${t.no}`} onClose={onClose}><p className="t-small mb-3">Enter what actually arrived. A shortfall is recorded against the transfer.</p>
    {(t.lines ?? []).map((l: any) => <div key={l.materialId} className="flex items-center gap-3 py-1"><span className="flex-1">{l.material} <span className="t-small">sent {l.sent}{l.unit}</span></span><input className="field !w-28" type="number" min="0" step="any" value={q[l.materialId]} onChange={(e) => setQ({ ...q, [l.materialId]: e.target.value })} aria-label={`${l.material} received`} /></div>)}
    {err && <p role="alert" className="text-[13px] mt-3" style={{ color: "var(--danger)" }}>{err}</p>}
    <div className="flex justify-end gap-2 mt-5"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={async () => { setErr(""); setBusy(true); try { await rpc("inventory.confirmTransfer", { transferId: t.id, received: Object.entries(q).map(([materialId, v]) => ({ materialId, qty: Number(v) })) }); onDone(); onClose(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }}>Confirm receipt</Busy></div></Modal>;
}

function CountDialog({ stores, onClose, onDone }: { stores: any[]; onClose: () => void; onDone: () => void }) {
  const [storeId, setStoreId] = useState(stores.find((s) => s.kind === "kitchen")?.id ?? stores[0]?.id ?? ""); const [kind, setKind] = useState("daily");
  const sheet = useLoad<any[]>(storeId ? "inventory.countSheet" : null, { storeId }, [storeId]);
  const [v, setV] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const rows = sheet.data ?? [];
  const entered = rows.filter((r) => v[r.material_id] !== undefined && v[r.material_id] !== "");
  return <Modal title="Count stock" onClose={onClose} wide>
    <div className="grid grid-cols-2 gap-3 mb-3"><div><label className="lbl">Store</label><select className="field" value={storeId} onChange={(e) => { setStoreId(e.target.value); setV({}); }}>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div><div><label className="lbl">Type</label><select className="field" value={kind} onChange={(e) => setKind(e.target.value)}><option value="daily">Daily key items</option><option value="monthly">Monthly full count</option></select></div></div>
    {sheet.data ? <div className="max-h-[48vh] overflow-auto"><DataTable dense rows={rows} empty="Nothing to count in this store." cols={[{ key: "name", label: "Material" }, { key: "unit", label: "Unit" }, { key: "counted", label: "Counted", render: (r: any) => <input className="field !w-28 !py-1" type="number" min="0" step="any" inputMode="decimal" value={v[r.material_id] ?? ""} onChange={(e) => setV({ ...v, [r.material_id]: e.target.value })} aria-label={`${r.name} counted`} /> }]} /></div> : <Loading error={sheet.error} />}
    <p className="t-small mt-2">The expected quantity is hidden while counting. Leave a row blank to skip it.</p>
    {err && <p role="alert" className="text-[13px] mt-2" style={{ color: "var(--danger)" }}>{err}</p>}
    <div className="flex justify-end gap-2 mt-4"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} disabled={!entered.length} onClick={async () => { setErr(""); setBusy(true); try { await rpc("inventory.submitCount", { storeId, kind, lines: entered.map((r) => ({ materialId: r.material_id, counted: Number(v[r.material_id]) })) }); onDone(); onClose(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }}>Submit count</Busy></div></Modal>;
}
