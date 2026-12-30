"use client";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { inr, rpc, useLoad, dt, dd } from "@/lib/api";
import { Busy, Confirm, DataTable, FormDialog, Loading, Modal, Pill, Seg, Status, useApp, useAct, opts } from "@/components/kit";
import { PageHeader } from "@/components/ui";

type L = { materialId: string; qty: string; rate?: string };

export default function Purchase() {
  const { branchId, can, toast, guarded } = useApp();
  const [tab, setTab] = useState<"indents" | "orders" | "vendors" | "invoices" | "reports">("orders");
  const indents = useLoad<any[]>(tab === "indents" ? "purchase.indents" : null, { branchId }, [tab, branchId]);
  const orders = useLoad<any[]>(tab === "orders" ? "purchase.orders" : null, {}, [tab]);
  const vendors = useLoad<any[]>("purchase.vendors", {}, []);
  const invoices = useLoad<any[]>(tab === "invoices" ? "purchase.invoices" : null, {}, [tab]);
  const rep = useLoad<any>(tab === "reports" ? "purchase.reports" : null, {}, [tab]);
  const mats = useLoad<any[]>("inventory.materials", {}, []);
  const stores = useLoad<any[]>("inventory.stores", {}, []);
  const [dlg, setDlg] = useState<any>(null); const { run } = useAct();
  const E = can("purchase", "E"), A = can("purchase", "A");
  return (
    <>
      <PageHeader title="Purchase" sub="Request stock, order it, receive it and match the supplier bill." actions={E && <>
        <button className="btn" onClick={() => setDlg({ k: "indent" })}>New indent</button><button className="btn btn-primary" onClick={() => setDlg({ k: "po" })}>New purchase order</button></>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "orders", label: "Purchase orders" }, { id: "indents", label: "Indents" }, { id: "vendors", label: "Vendors" }, { id: "invoices", label: "Supplier invoices" }, { id: "reports", label: "Reports" }]} />

      {tab === "indents" && (indents.data ? <DataTable rows={indents.data} empty="No indents." cols={[{ key: "no", label: "Stock request" }, { key: "branch", label: "Branch" }, { key: "at", label: "Raised", render: (r: any) => dt(r.at) }, { key: "lines", label: "Items", render: (r: any) => (r.lines ?? []).map((l: any) => `${l.name} ${l.qty}${l.unit}`).join(", ") }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> },
        { key: "x", label: "", render: (r: any) => (r.status === "submitted" && A ? <span className="flex gap-2"><button className="btn btn-primary !py-1" onClick={() => run(async () => { await rpc("purchase.decideIndent", { id: r.id, approve: true }); await indents.reload(); }, "Indent approved")}>Approve</button><button className="btn !py-1" onClick={() => run(async () => { await rpc("purchase.decideIndent", { id: r.id, approve: false }); await indents.reload(); }, "Indent rejected")}>Reject</button></span> : null) }]} /> : <Loading error={indents.error} />)}

      {tab === "orders" && (orders.data ? <DataTable rows={orders.data} empty="No purchase orders yet." cols={[{ key: "no", label: "Order" }, { key: "vendor", label: "Vendor" }, { key: "branch", label: "Branch", render: (r: any) => r.branch ?? "Head office" }, { key: "at", label: "Date", render: (r: any) => dd(r.at) }, { key: "lines", label: "Items", render: (r: any) => (r.lines ?? []).map((l: any) => `${l.name} ${l.qty}${l.unit}`).join(", ") }, { key: "value", label: "Value", right: true, render: (r: any) => inr(r.value, 2) }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> },
        { key: "x", label: "", render: (r: any) => <span className="flex gap-2">{["issued", "part_received"].includes(r.status) && E && <button className="btn btn-primary !py-1" onClick={() => setDlg({ k: "grn", po: r })}>Receive goods</button>}{r.grns?.length > 0 && can("finance", "E") && <button className="btn !py-1" onClick={() => setDlg({ k: "inv", po: r })}>Enter invoice</button>}</span> }]} /> : <Loading error={orders.error} />)}

      {tab === "vendors" && (vendors.data ? <>{E && <button className="btn btn-primary mb-3" onClick={() => setDlg({ k: "vendor" })}><Plus size={15} />New vendor</button>}<DataTable rows={vendors.data} onRow={E ? (r) => setDlg({ k: "vendor", v: r }) : undefined} empty="No vendors." cols={[{ key: "name", label: "Vendor" }, { key: "gstin", label: "GSTIN" }, { key: "fssai_no", label: "FSSAI" }, { key: "fssai_expiry", label: "FSSAI valid till", render: (r: any) => (r.fssai_expired ? <Pill tone="danger">Expired {dd(r.fssai_expiry)}</Pill> : dd(r.fssai_expiry)) }, { key: "payment_terms_days", label: "Terms", render: (r: any) => `${r.payment_terms_days} days` }, { key: "approved", label: "", render: (r: any) => <>{!r.active && <Pill tone="danger">Switched off</Pill>}{!r.approved && <Pill tone="warning">Not approved</Pill>}</> }]} actions={E ? [{ label: "Edit", onClick: (r: any) => setDlg({ k: "vendor", v: r }) }, { label: "Switch off", danger: true, show: (r: any) => r.active, onClick: (r: any) => setDlg({ k: "vendorOff", v: r }) }, { label: "Switch on", show: (r: any) => !r.active, onClick: async (r: any) => { await rpc("purchase.setVendorActive", { id: r.id, active: true }); vendors.reload(); toast("Vendor switched on"); } }] : undefined} /></> : <Loading />)}

      {tab === "invoices" && (invoices.data ? <DataTable rows={invoices.data} empty="No supplier invoices." cols={[{ key: "inv_no", label: "Invoice" }, { key: "vendor", label: "Vendor" }, { key: "po_no", label: "Order" }, { key: "inv_date", label: "Date", render: (r: any) => dd(r.inv_date) }, { key: "amount", label: "Billed", right: true, render: (r: any) => inr(r.amount, 2) }, { key: "expected_amount", label: "Per goods received", right: true, render: (r: any) => inr(r.expected_amount, 2) }, { key: "difference", label: "Difference", right: true, render: (r: any) => <span style={{ color: r.difference ? "var(--danger)" : undefined }}>{inr(r.difference, 2)}</span> }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> },
        { key: "x", label: "", render: (r: any) => (r.status === "held" && can("finance", "A") ? <button className="btn btn-primary !py-1" onClick={() => setDlg({ k: "approveInv", i: r })}>Approve mismatch</button> : null) }]} /> : <Loading error={invoices.error} />)}

      {tab === "reports" && (rep.data ? <div className="grid gap-5">
        <section><h2 className="t-h3 mb-2">Pending deliveries</h2><DataTable rows={rep.data.pending} empty="Nothing pending." cols={[{ key: "no", label: "Order" }, { key: "vendor", label: "Vendor" }, { key: "material", label: "Material" }, { key: "pending", label: "Pending", right: true }]} /></section>
        <section><h2 className="t-h3 mb-2">Vendor quality</h2><DataTable rows={rep.data.vendorQuality} empty="No receipts yet." cols={[{ key: "vendor", label: "Vendor" }, { key: "accepted", label: "Accepted", right: true }, { key: "rejected", label: "Rejected", right: true }, { key: "short", label: "Short", right: true }]} /></section>
        <section><h2 className="t-h3 mb-2">Purchase register</h2><DataTable rows={rep.data.register} cols={[{ key: "no", label: "Order" }, { key: "vendor", label: "Vendor" }, { key: "at", label: "Date", render: (r: any) => dd(r.at) }, { key: "value", label: "Value", right: true, render: (r: any) => inr(r.value, 2) }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> }]} /></section></div> : <Loading error={rep.error} />)}

      {dlg?.k === "indent" && <IndentDialog stores={stores.data ?? []} mats={mats.data ?? []} branchId={branchId} onClose={() => setDlg(null)} onDone={() => { indents.reload(); setTab("indents"); toast("Indent raised"); }} />}
      {dlg?.k === "po" && <PoDialog stores={stores.data ?? []} vendors={vendors.data ?? []} mats={mats.data ?? []} onClose={() => setDlg(null)} onDone={() => { orders.reload(); toast("Purchase order issued"); }} />}
      {dlg?.k === "grn" && <GrnDialog po={dlg.po} onClose={() => setDlg(null)} onDone={() => { orders.reload(); toast("Goods received. Stock updated at the receipt price."); }} />}
      {dlg?.k === "inv" && <FormDialog title={`Invoice for ${dlg.po.no}`} onClose={() => setDlg(null)} fields={[{ key: "grnId", label: "Goods receipt", type: "select", required: true, options: (dlg.po.grns ?? []).map((g: any) => ({ v: g.id, l: g.no })) }, { key: "invNo", label: "Supplier invoice number", required: true, half: true }, { key: "invDate", label: "Invoice date", type: "date", required: true, half: true }, { key: "amount", label: "Invoice amount", type: "number", min: 0.01, required: true }]} initial={{ grnId: dlg.po.grns?.[0]?.id }}
        onSubmit={async (v) => { const r = await rpc("purchase.invoice", { poId: dlg.po.id, ...v }); toast(r.status === "held" ? "Invoice held: it does not match the goods received" : "Invoice matched"); }} />}
      {dlg?.k === "approveInv" && <FormDialog title={`Approve ${dlg.i.inv_no}`} submit="Approve" onClose={() => setDlg(null)} fields={[{ key: "reason", label: "Reason for accepting the difference", required: true }]} onSubmit={async (v) => { const r = await guarded("purchase.approveInvoice", { id: dlg.i.id, reason: v.reason }, "Approving a supplier invoice that does not match"); if (!r) throw new Error("Not approved"); invoices.reload(); }} />}
      {dlg?.k === "vendorOff" && <Confirm title={`Switch off ${dlg.v.name}?`} text="No new purchase orders can be raised for this vendor. Past orders and invoices stay. You can switch them back on any time." ok="Switch off" danger onClose={() => setDlg(null)} onYes={async () => { await rpc("purchase.setVendorActive", { id: dlg.v.id, active: false }); vendors.reload(); }} />}
      {dlg?.k === "vendor" && <FormDialog title={dlg.v ? `Edit ${dlg.v.name}` : "New vendor"} onClose={() => setDlg(null)} initial={dlg.v ? { name: dlg.v.name, gstin: dlg.v.gstin, fssaiNo: dlg.v.fssai_no, fssaiExpiry: dd(dlg.v.fssai_expiry), paymentTermsDays: dlg.v.payment_terms_days, foodVendor: dlg.v.food_vendor, approved: dlg.v.approved } : { paymentTermsDays: 15, foodVendor: true, approved: true }} fields={[
        { key: "name", label: "Name", required: true }, { key: "gstin", label: "GSTIN", half: true, pattern: /^$|^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, patternMsg: "GSTIN must be 15 characters" }, { key: "paymentTermsDays", label: "Payment terms in days", type: "number", min: 0, half: true },
        { key: "fssaiNo", label: "FSSAI number", half: true, pattern: /^$|^[0-9]{14}$/, patternMsg: "FSSAI is 14 digits" }, { key: "fssaiExpiry", label: "FSSAI valid till", type: "date", half: true, hint: "Food vendors with an expired licence cannot be ordered from." }, { key: "foodVendor", label: "Supplies food items", type: "checkbox" }, { key: "approved", label: "Approved for ordering", type: "checkbox" }]}
        onSubmit={async (v) => { await rpc("purchase.saveVendor", { id: dlg.v?.id, ...v, gstin: v.gstin || undefined, fssaiNo: v.fssaiNo || undefined, fssaiExpiry: v.fssaiExpiry || undefined }); vendors.reload(); toast("Vendor saved"); }} />}
    </>
  );
}

function Lines({ mats, lines, setLines, rate }: { mats: any[]; lines: L[]; setLines: (l: L[]) => void; rate?: boolean }) {
  const set = (i: number, p: Partial<L>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return <div className="grid gap-2 mt-3">{lines.map((l, i) => <div key={i} className="flex gap-2"><select className="field flex-1" value={l.materialId} onChange={(e) => set(i, { materialId: e.target.value })} aria-label="Material"><option value="">Choose material</option>{mats.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}</select>
    <input className="field !w-24" type="number" min="0" step="any" placeholder="Qty" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Quantity" />
    {rate && <input className="field !w-24" type="number" min="0" step="any" placeholder="Rate" value={l.rate ?? ""} onChange={(e) => set(i, { rate: e.target.value })} aria-label="Rate" />}
    {lines.length > 1 && <button className="btn !px-3" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} /></button>}</div>)}
    <button className="btn w-fit" onClick={() => setLines([...lines, { materialId: "", qty: "", rate: "" }])}><Plus size={15} />Add line</button></div>;
}
const check = (ls: L[]) => { if (!ls.length || ls.some((l) => !l.materialId || !(Number(l.qty) > 0))) throw new Error("Each line needs a material and a quantity above zero"); };

function useSubmit(fn: () => Promise<any>, close: () => void) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  return { busy, err, go: async () => { setErr(""); setBusy(true); try { await fn(); close(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } } };
}
function Foot({ s, onClose, label }: { s: ReturnType<typeof useSubmit>; onClose: () => void; label: string }) {
  return <>{s.err && <p role="alert" className="text-[13px] mt-3" style={{ color: "var(--danger)" }}>{s.err}</p>}<div className="flex justify-end gap-2 mt-5"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={s.busy} onClick={s.go}>{label}</Busy></div></>;
}

function IndentDialog({ stores, mats, branchId, onClose, onDone }: { stores: any[]; mats: any[]; branchId: string; onClose: () => void; onDone: () => void }) {
  const mine = stores.filter((s) => s.branch_id === branchId);
  const [storeId, setStoreId] = useState(mine.find((s) => s.kind === "main")?.id ?? mine[0]?.id ?? ""); const [needed, setNeeded] = useState(""); const [lines, setLines] = useState<L[]>([{ materialId: "", qty: "" }]); const [reorder, setReorder] = useState(false);
  const s = useSubmit(async () => { if (!reorder) check(lines); await rpc("purchase.indent", { branchId, storeId, neededBy: needed || undefined, fromReorder: reorder, lines: reorder ? undefined : lines.map((l) => ({ materialId: l.materialId, qty: Number(l.qty) })) }); onDone(); }, onClose);
  return <Modal title="New indent" onClose={onClose}><div className="grid grid-cols-2 gap-3"><div><label className="lbl">Store</label><select className="field" value={storeId} onChange={(e) => setStoreId(e.target.value)}>{mine.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div><div><label className="lbl">Needed by</label><input className="field" type="date" value={needed} onChange={(e) => setNeeded(e.target.value)} /></div></div>
    <label className="flex items-center gap-2 mt-3 text-[14px]"><input type="checkbox" checked={reorder} onChange={(e) => setReorder(e.target.checked)} />Fill from the reorder list (everything at or below its reorder level, up to par)</label>
    {!reorder && <Lines mats={mats} lines={lines} setLines={setLines} />}<Foot s={s} onClose={onClose} label="Raise indent" /></Modal>;
}

function PoDialog({ stores, vendors, mats, onClose, onDone }: { stores: any[]; vendors: any[]; mats: any[]; onClose: () => void; onDone: () => void }) {
  const [vendorId, setVendorId] = useState(""); const [storeId, setStoreId] = useState(stores.find((x) => x.kind === "main")?.id ?? stores[0]?.id ?? ""); const [via, setVia] = useState("email"); const [lines, setLines] = useState<L[]>([{ materialId: "", qty: "", rate: "" }]);
  const v = vendors.find((x) => x.id === vendorId);
  const s = useSubmit(async () => { if (!vendorId) throw new Error("Choose a vendor"); check(lines); await rpc("purchase.createPO", { vendorId, storeId, sentVia: via, lines: lines.map((l) => ({ materialId: l.materialId, qty: Number(l.qty), rate: l.rate ? Number(l.rate) : undefined })) }); onDone(); }, onClose);
  return <Modal title="New purchase order" onClose={onClose} wide><div className="grid grid-cols-3 gap-3"><div><label className="lbl">Vendor</label><select className="field" value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Choose vendor</option>{vendors.filter((x) => x.approved).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
    <div><label className="lbl">Deliver to</label><select className="field" value={storeId} onChange={(e) => setStoreId(e.target.value)}>{stores.map((x) => <option key={x.id} value={x.id}>{x.branch} · {x.name}</option>)}</select></div><div><label className="lbl">Send by</label><select className="field" value={via} onChange={(e) => setVia(e.target.value)}><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></div></div>
    {v?.fssai_expired && <p role="alert" className="t-small mt-2" style={{ color: "var(--danger)" }}>This vendor's FSSAI licence has expired. The order will be refused.</p>}
    <p className="t-small mt-3">Leave the rate blank to use the vendor's agreed rate.</p><Lines mats={mats} lines={lines} setLines={setLines} rate /><Foot s={s} onClose={onClose} label="Issue order" /></Modal>;
}

function GrnDialog({ po, onClose, onDone }: { po: any; onClose: () => void; onDone: () => void }) {
  const { guarded } = useApp();
  const [rows, setRows] = useState<Record<string, { accepted: string; short: string; rejected: string; expiry: string; batchNo: string }>>(Object.fromEntries((po.lines ?? []).map((l: any) => [l.material_id, { accepted: String(Math.max(0, l.qty - l.received)), short: "", rejected: "", expiry: "", batchNo: "" }])));
  const set = (id: string, p: any) => setRows({ ...rows, [id]: { ...rows[id], ...p } });
  const s = useSubmit(async () => {
    const lines = (po.lines ?? []).map((l: any) => { const r = rows[l.material_id]; return { materialId: l.material_id, accepted: Number(r.accepted || 0), short: Number(r.short || 0), rejected: Number(r.rejected || 0), expiry: r.expiry || undefined, batchNo: r.batchNo || undefined }; });
    if (lines.every((l: any) => l.accepted + l.short + l.rejected === 0)) throw new Error("Enter what arrived");
    const out = await guarded("purchase.receive", { poId: po.id, lines }, "Receiving more than ordered"); if (!out) throw new Error("Not received"); onDone();
  }, onClose);
  return <Modal title={`Receive goods · ${po.no}`} onClose={onClose} wide>
    <div className="overflow-auto"><table className="w-full text-[13px]"><thead><tr className="text-left t-small"><th className="py-1">Material</th><th>Ordered</th><th>Already in</th><th>Accepted</th><th>Short</th><th>Rejected</th><th>Expiry</th></tr></thead><tbody>
      {(po.lines ?? []).map((l: any) => { const r = rows[l.material_id]; return <tr key={l.material_id}><td className="py-1 font-bold">{l.name}</td><td>{l.qty} {l.unit}</td><td>{l.received}</td>
        {(["accepted", "short", "rejected"] as const).map((k) => <td key={k}><input className="field !w-20 !py-1" type="number" min="0" step="any" value={r[k]} onChange={(e) => set(l.material_id, { [k]: e.target.value })} aria-label={`${l.name} ${k}`} /></td>)}
        <td><input className="field !w-36 !py-1" type="date" value={r.expiry} onChange={(e) => set(l.material_id, { expiry: e.target.value })} aria-label={`${l.name} expiry`} /></td></tr>; })}</tbody></table></div>
    <p className="t-small mt-2">Receiving above the ordered quantity beyond tolerance needs a manager PIN. Rejected goods do not enter stock.</p><Foot s={s} onClose={onClose} label="Post receipt" /></Modal>;
}
