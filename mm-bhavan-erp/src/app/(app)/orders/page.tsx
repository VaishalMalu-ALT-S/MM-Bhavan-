"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Printer, Undo2, Ban, BadgeIndianRupee, Search, CheckCircle2 } from "lucide-react";
import { inr, rpc, useEvents, useLoad, dt, todayIst } from "@/lib/api";
import { DataTable, FormDialog, Loading, Modal, Seg, Status, useApp, useAct, Pill, Busy } from "@/components/kit";
import { PageHeader } from "@/components/ui";
import { drawReceipt, printCanvas } from "@/lib/receipt";

const CH = [["", "All channels"], ["dine_in", "Dine in"], ["takeaway", "Takeaway"], ["own_delivery", "Own delivery"], ["swiggy", "Swiggy"], ["zomato", "Zomato"]];
const ST = [["", "All status"], ["placed", "Placed"], ["in_kitchen", "In kitchen"], ["ready", "Ready"], ["served", "Served"], ["billed", "Billed"], ["paid", "Paid"], ["cancelled", "Cancelled"], ["refunded", "Refunded"]];

export default function Orders() {
  const { branchId, can } = useApp();
  const [f, setF] = useState({ channel: "", status: "", from: todayIst(), to: todayIst(), q: "" }); const [view, setView] = useState<"all" | "held" | "advance">("all");
  const [pick, setPick] = useState<string | null>(null); const [pickDlg, setPickDlg] = useState<"cancel" | null>(null); const [layout, setLayout] = useState<"cards" | "table">("cards");
  const body = { branchId, channel: f.channel || undefined, status: f.status || undefined, from: f.from, to: f.to, q: f.q || undefined, heldOnly: view === "held" || undefined, advanceOnly: view === "advance" || undefined };
  const { data, loading, error, reload } = useLoad<any[]>(branchId ? "order.list" : null, body, [branchId, f, view]);
  useEvents(["order", "kot"], reload);
  return (
    <>
      <PageHeader title="Recent orders" sub="Every order with its full timeline. Status only moves forward." actions={can("pos", "E") && <Link href="/pos" className="btn btn-primary">+ New order</Link>} />
      <Seg value={view} onChange={setView} options={[{ id: "all", label: "All orders" }, { id: "held", label: "Held" }, { id: "advance", label: "Advance orders" }]} />
      <div className="flex flex-wrap gap-2 mb-4">
        <div className="relative"><Search size={14} className="absolute left-3 top-3.5 text-ink3" /><input className="field !pl-8 !w-56" placeholder="Bill number or phone" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search orders" /></div>
        <select className="field !w-auto" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })} aria-label="Channel">{CH.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select className="field !w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status">{ST.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input className="field !w-auto" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" /><input className="field !w-auto" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" />
      </div>
      <div className="flex justify-end -mt-1 mb-3"><div className="inline-flex rounded-full bg-[#F1F4F2] p-1 text-[13px] font-semibold" role="group" aria-label="Layout">{(["cards", "table"] as const).map((v) => <button key={v} aria-pressed={layout === v} className={`px-3.5 py-1.5 rounded-full ${layout === v ? "bg-white shadow-sm" : "text-ink2"}`} onClick={() => setLayout(v)}>{v === "cards" ? "Cards" : "Table"}</button>)}</div></div>
      {loading ? <Loading /> : !data ? <Loading error={error} retry={reload} /> : layout === "cards" ? (!data.length ? <div className="card p-8 text-center text-ink2">No orders match these filters.</div> :
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{data.map((r: any) => <OrderCard key={r.id} r={r} onOpen={() => { setPickDlg(null); setPick(r.id); }} onCancel={() => { setPickDlg("cancel"); setPick(r.id); }} canBill={can("pos", "E")} canCancel={can("orders", "E")} />)}</div>) : <DataTable rows={data} onRow={(r) => setPick(r.id)} empty="No orders match these filters." cols={[
        { key: "bill_no", label: "Bill", render: (r: any) => r.bill_no ?? (r.token_no ? `Token ${r.token_no}` : "Not billed") }, { key: "created_at", label: "Time", render: (r: any) => dt(r.created_at) },
        { key: "channel", label: "Channel", render: (r: any) => String(r.channel).replace(/_/g, " ") }, { key: "table_name", label: "Table" }, { key: "status", label: "Status", render: (r: any) => <span className="flex gap-1"><Status v={r.status} />{r.held && <Pill tone="warning">held</Pill>}{r.is_advance && <Pill tone="accent">advance</Pill>}</span> },
        { key: "modes", label: "Paid by" }, { key: "customer", label: "Customer", render: (r: any) => r.customer ?? r.phone ?? "" }, { key: "total", label: "Total", right: true, render: (r: any) => inr(r.total, 2) }]} />}
      {pick && <Detail id={pick} initialDlg={pickDlg} onClose={() => { setPick(null); setPickDlg(null); }} onChange={reload} />}
    </>
  );
}

const CH_TAG: Record<string, [string, string, string]> = { dine_in: ["Dine in", "#E5EEF8", "#1F5FA8"], takeaway: ["Takeaway", "#EFE6F7", "#6B3FA0"], own_delivery: ["Delivery", "#FFF1D6", "#986F2A"], swiggy: ["Swiggy", "#FDE8DC", "#B4531C"], zomato: ["Zomato", "#FBE3E6", "#B3261E"] };
const ST_TAG: Record<string, [string, string, string]> = { paid: ["Paid", "#E3F3EA", "#1B7A4B"], served: ["Ready to bill", "#E3F3EA", "#1B7A4B"], ready: ["Ready to serve", "#E3F3EA", "#1B7A4B"], in_kitchen: ["In the kitchen", "#FFF1D6", "#986F2A"], placed: ["Placed", "#E5EEF8", "#1F5FA8"], billed: ["Bill printed", "#E5EEF8", "#1F5FA8"], cancelled: ["Cancelled", "#FBE6E4", "#B3261E"], refunded: ["Refunded", "#F2EDE0", "#7A6A3A"] };
function OrderCard({ r, onOpen, onCancel, canBill, canCancel }: { r: any; onOpen: () => void; onCancel: () => void; canBill: boolean; canCancel: boolean }) {
  const ch = CH_TAG[r.channel] ?? [String(r.channel).replace(/_/g, " "), "#EEF1EF", "#3E4C45"], st = ST_TAG[r.status] ?? [String(r.status).replace(/_/g, " "), "#EEF1EF", "#3E4C45"];
  const open = !["paid", "cancelled", "refunded"].includes(r.status);
  const M = ({ k, v }: { k: string; v: string }) => <div className="min-w-0"><div className="t-small">{k}</div><div className="text-[13.5px] font-semibold truncate" title={v}>{v}</div></div>;
  return <article className="card p-4 flex flex-col">
    <div className="flex items-center gap-2"><span className="badge" style={{ background: ch[1], color: ch[2] }}>{ch[0]}</span>{r.held && <span className="badge" style={{ background: "#FFF1D6", color: "#986F2A" }}>Held</span>}<span className="badge ml-auto" style={{ background: st[1], color: st[2] }}>{st[0]}</span></div>
    <div className="text-[19px] font-bold num mt-3 truncate" title={r.bill_no ?? ""}>{r.bill_no ?? (r.token_no ? `Token ${r.token_no}` : "Not billed yet")}</div>
    <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 mt-3">
      <M k="Customer" v={r.customer ?? r.phone ?? "Walk-in"} /><M k="Date and time" v={dt(r.created_at)} />
      <M k="Table" v={r.table_name ? `Table ${r.table_name}` : "No table"} /><M k="Items" v={`${r.item_count ?? 0} ${Number(r.item_count) === 1 ? "item" : "items"}`} />
      <M k="Staff" v={r.cashier ?? "-"} /><M k={r.modes ? "Paid by" : "Total"} v={r.modes ? `${r.modes}, ${inr(r.total, 2)}` : inr(r.total, 2)} />
    </div>
    {r.item_names && <p className="t-small mt-3 line-clamp-2" title={r.item_names}>{r.item_names}</p>}
    <div className="mt-auto pt-4 grid gap-2"><button className={`btn justify-center ${open ? "btn-primary" : ""}`} onClick={onOpen}>View order detail<span aria-hidden="true"> &rsaquo;</span></button>
      <div className="grid grid-cols-2 gap-2">
        <button className="btn justify-center" disabled={!open || !canCancel} title={open ? "" : "This order is closed"} onClick={onCancel}>Cancel order</button>
        {open && canBill ? <Link className="btn btn-primary justify-center" href={`/pos?order=${r.id}`}>Complete order</Link> : <button className="btn justify-center" disabled>Complete order</button>}
      </div></div>
  </article>;
}

function Detail({ id, onClose, onChange, initialDlg }: { id: string; onClose: () => void; onChange: () => void; initialDlg?: "cancel" | null }) {
  const { can, guarded, toast, me, branch } = useApp();
  const d = useLoad<any>("order.get", { orderId: id }, [id]); const { run } = useAct();
  const [dlg, setDlg] = useState<null | "reprint" | "cancel" | "refund" | "back" | "advance" | "upi">(initialDlg ?? null);
  if (!d.data) return <Modal title="Order" onClose={onClose}><Loading error={d.error} /></Modal>;
  const { order: o, items, payments, events, kots } = d.data;
  const closed = ["paid", "cancelled", "refunded"].includes(o.status);
  const paid = payments.filter((p: any) => p.status === "confirmed").reduce((s: number, p: any) => s + p.amount, 0);
  const pendingUpi = payments.filter((p: any) => p.status === "pending" && p.mode === "upi");
  const after = async () => { await d.reload(); onChange(); };
  async function printBill(reason: string) {
    await rpc("order.reprint", { orderId: id, reason, kind: "bill" });
    const c = await drawReceipt({ order: o, items, payments, branch: { name: o.branch_name, address: o.address, gstin: o.gstin, fssai_no: o.fssai_no, tax_regime: o.tax_regime }, billLangs: branch?.bill_langs ?? "en", brand: me.brand?.app_name, header: me.brand?.bill_header, footer: me.brand?.bill_footer, kind: "duplicate" }, 576);
    printCanvas(c, 80);
  }
  return (
    <Modal title={o.bill_no ? `Bill ${o.bill_no}` : o.token_no ? `Token ${o.token_no}` : "Order"} onClose={onClose} wide>
      <div className="flex flex-wrap items-center gap-2 mb-3"><Status v={o.status} /><Pill tone="info">{String(o.channel).replace(/_/g, " ")}</Pill>{o.table_name && <Pill tone="info">Table {o.table_name}</Pill>}<span className="t-small">{dt(o.created_at)} · {o.cashier_name}</span>{o.customer_name && <span className="t-small">· {o.customer_name} {o.customer_phone}</span>}</div>
      <div className="grid gap-4 md:grid-cols-[1.3fr_1fr]">
        <div>
          <table className="tbl"><thead><tr><th>Item</th><th className="!text-right">Qty</th><th className="!text-right">Rate</th><th>Kitchen</th></tr></thead><tbody>
            {items.map((i: any) => <tr key={i.id} className={i.cancelled ? "opacity-50 line-through" : ""}><td className="font-bold">{i.name}{i.notes && <div className="t-small font-normal">{i.notes}</div>}</td><td className="text-right num">{Number(i.qty)}</td><td className="text-right num">{inr(i.rate, 2)}</td><td>{i.cancelled ? <Pill tone="danger">cancelled</Pill> : <Status v={i.kitchen_status} />}</td></tr>)}</tbody></table>
          <div className="mt-3 grid gap-1 text-[13px]">
            {[["Subtotal", o.subtotal], ["Discount", -o.discount], ["Packing", o.packing], ["Service charge", o.service_charge], ["Delivery", o.delivery_charge], ["CGST", o.cgst], ["SGST", o.sgst], ["Round off", o.round_off]].filter(([, v]) => Math.abs(v as number) > 0.004).map(([k, v]) => <div key={k as string} className="flex"><span className="t-small flex-1">{k}</span><span className="num">{(v as number) < 0 ? "-" : ""}{inr(Math.abs(v as number), 2)}</span></div>)}
            <div className="flex font-extrabold text-[16px] pt-2 mt-1 border-t border-line"><span className="flex-1">Total</span><span className="num">{inr(o.total, 2)}</span></div>
            <div className="flex t-small"><span className="flex-1">Paid</span><span className="num">{inr(paid, 2)}</span></div>
          </div>
          <h3 className="t-h3 mt-4 mb-2">Payments</h3>
          {!payments.length ? <p className="t-small">No payment yet.</p> : payments.map((p: any) => <div key={p.id} className="flex items-center gap-2 text-[13px] py-1"><span className="capitalize font-bold w-16">{p.mode}</span><span className="num flex-1">{inr(p.amount, 2)}{p.utr ? ` · ${p.utr}` : ""}</span><Status v={p.status} /></div>)}
        </div>
        <div>
          <h3 className="t-h3 mb-2">Timeline</h3>
          <ol className="relative pl-4 grid gap-3 border-l-2 border-line">{events.map((e: any) => <li key={e.id} className="text-[13px]"><span className="absolute -left-[5px] w-2 h-2 rounded-full mt-1.5" style={{ background: "var(--primary)" }} /><div className="font-bold">{e.note || (e.to_status ? `Status: ${e.to_status.replace(/_/g, " ")}` : "Updated")}</div><div className="t-small">{dt(e.at)} · {e.by_name ?? "System"}</div></li>)}</ol>
          {kots.length > 0 && <p className="t-small mt-3">KOTs: {kots.map((k: any) => `#${k.no} ${k.station} (${k.status})`).join(", ")}</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-line">
        {!closed && can("pos", "E") && <Link className="btn btn-primary" href={`/pos?order=${id}`}>Open in POS</Link>}
        {pendingUpi.length > 0 && can("collections", "E") && <button className="btn" onClick={() => setDlg("upi")}><CheckCircle2 size={15} />Confirm UPI payment</button>}
        {o.bill_no && can("pos", "E") && <button className="btn" onClick={() => setDlg("reprint")}><Printer size={15} />Reprint bill</button>}
        {o.status === "paid" && can("collections", "E") && <button className="btn" onClick={() => setDlg("refund")}><BadgeIndianRupee size={15} />Refund</button>}
        {!closed && o.is_advance && can("collections", "E") && <button className="btn" onClick={() => setDlg("advance")}>Take advance</button>}
        {can("orders", "A") && ["served", "billed", "ready"].includes(o.status) && <button className="btn" onClick={() => setDlg("back")}><Undo2 size={15} />Step status back</button>}
        {!["cancelled", "refunded"].includes(o.status) && can("orders", "E") && o.status !== "paid" && <button className="btn btn-danger" onClick={() => setDlg("cancel")}><Ban size={15} />Cancel order</button>}
      </div>
      {dlg === "reprint" && <FormDialog title="Reprint bill" submit="Print duplicate" onClose={() => setDlg(null)} fields={[{ key: "reason", label: "Reason for reprint", required: true }]} onSubmit={async (v) => printBill(v.reason)} />}
      {dlg === "cancel" && <FormDialog title="Cancel order" submit="Cancel order" onClose={() => setDlg(null)} fields={[{ key: "reason", label: "Reason", required: true }]} onSubmit={async (v) => { const r = await guarded("order.cancel", { orderId: id, reason: v.reason }, "Cancelling this order"); if (!r) throw new Error("Order not cancelled"); await after(); }} />}
      {dlg === "refund" && <FormDialog title="Refund" submit="Refund" onClose={() => setDlg(null)} fields={[{ key: "amount", label: "Amount", type: "number", min: 1, max: o.total, required: true, hint: `Up to ${inr(o.total, 2)}. After the business day a credit note is issued.` }, { key: "reason", label: "Reason", required: true }]} onSubmit={async (v) => { const r = await guarded("order.refund", { orderId: id, ...v }, `Refund of ${inr(v.amount, 2)}`); if (!r) throw new Error("Refund not made"); await after(); }} />}
      {dlg === "back" && <FormDialog title="Step status back" submit="Move back" onClose={() => setDlg(null)} fields={[{ key: "to", label: "Move to", type: "select", required: true, options: ["placed", "in_kitchen", "ready", "served"].map((x) => ({ v: x, l: x.replace(/_/g, " ") })) }, { key: "reason", label: "Reason", required: true }]} onSubmit={async (v) => { const r = await guarded("order.stepBack", { orderId: id, ...v }, "Moving an order back"); if (!r) throw new Error("Status not changed"); await after(); }} />}
      {dlg === "advance" && <FormDialog title="Take advance" submit="Take advance" onClose={() => setDlg(null)} fields={[{ key: "mode", label: "Mode", type: "select", required: true, options: [{ v: "cash", l: "Cash" }, { v: "upi", l: "UPI" }, { v: "card", l: "Card" }] }, { key: "amount", label: "Amount", type: "number", min: 1, required: true }, { key: "utr", label: "UPI reference or card slip" }]} onSubmit={async (v) => { await rpc("order.takeAdvance", { orderId: id, ...v }); await after(); }} />}
      {dlg === "upi" && pendingUpi[0] && <FormDialog title="Confirm UPI payment" submit="Confirm received" onClose={() => setDlg(null)} fields={[{ key: "utr", label: "UTR from the bank app", required: true, hint: "Check the bank app, not the customer's screen." }]} onSubmit={async (v) => { const r = await guarded("order.confirmUpi", { paymentId: pendingUpi[0].id, utr: v.utr }, "Confirming a UPI payment by UTR"); if (!r) throw new Error("Payment not confirmed"); await after(); }} />}
    </Modal>
  );
}
