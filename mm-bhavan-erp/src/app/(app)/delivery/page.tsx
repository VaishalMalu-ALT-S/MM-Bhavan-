"use client";
import { useEffect, useState } from "react";
import { Check, X, Bike, Power, Timer } from "lucide-react";
import { inr, rpc, useEvents, useLoad, dt } from "@/lib/api";
import { DataTable, FormDialog, Loading, Seg, Status, useApp, useAct, Pill, Empty, opts } from "@/components/kit";
import { PageHeader } from "@/components/ui";

export default function Delivery() {
  const { branchId, can, guarded } = useApp();
  const b = useLoad<any>(branchId ? "delivery.board" : null, { branchId }, [branchId]);
  const rep = useLoad<any>("delivery.reports", { branchId }, [branchId]);
  const [tab, setTab] = useState<"live" | "stores" | "zones" | "issues" | "reports">("live"); const [dlg, setDlg] = useState<any>(null); const [now, setNow] = useState(Date.now());
  const { run } = useAct();
  useEvents(["delivery", "order"], b.reload);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  if (!b.data) return <Loading error={b.error} retry={b.reload} />;
  const d = b.data; const E = can("delivery", "E"); const A = can("delivery", "A");
  const act = (fn: () => Promise<any>, ok?: string) => run(async () => { await fn(); await b.reload(); }, ok);
  const incoming = d.orders.filter((o: any) => o.platform_status === "new");
  return (
    <>
      <PageHeader title="Delivery Orders" sub="Swiggy, Zomato and your own delivery. Platform GST is not charged again on these bills." actions={E && <button className="btn btn-primary" onClick={() => setDlg({ k: "incoming" })}>Log platform order</button>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "live", label: "Live orders", count: d.orders.length }, { id: "stores", label: "Stores and menu sync" }, { id: "zones", label: "Zones" }, { id: "issues", label: "Issues", count: d.issues.length }, { id: "reports", label: "Reports" }]} />
      {tab === "live" && <>
        {incoming.map((o: any) => { const left = Math.max(0, Math.floor((new Date(o.accept_by).getTime() - now) / 1000));
          return <div key={o.id} className="card p-4 mb-3 flex flex-wrap items-center gap-4" style={{ borderColor: left < 30 ? "var(--danger)" : undefined }}>
            <Pill tone="accent">{o.channel}</Pill><div className="flex-1 min-w-[220px]"><div className="font-extrabold">{o.ext_ref} · {inr(o.total, 2)}</div><div className="t-small">{o.items}</div></div>
            <div className="flex items-center gap-1 font-extrabold num" style={{ color: left < 30 ? "var(--danger)" : "var(--warning)" }}><Timer size={16} />{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</div>
            {E && <><button className="btn btn-primary touch" onClick={() => setDlg({ k: "accept", o })}><Check size={16} />Accept</button><button className="btn touch" onClick={() => setDlg({ k: "reject", o })}><X size={16} />Reject</button></>}</div>; })}
        <DataTable rows={d.orders.filter((o: any) => o.platform_status !== "new")} empty="No delivery orders today." cols={[
          { key: "ext_ref", label: "Order", render: (o: any) => o.ext_ref ?? o.bill_no ?? `Token ${o.token_no}` }, { key: "channel", label: "Channel", render: (o: any) => String(o.channel).replace(/_/g, " ") }, { key: "items", label: "Items" }, { key: "platform_status", label: "Platform", render: (o: any) => (o.platform_status ? <Status v={o.platform_status} /> : "") },
          { key: "rider", label: "Rider", render: (o: any) => o.rider ?? "" }, { key: "total", label: "Total", right: true, render: (o: any) => inr(o.total, 2) },
          { key: "x", label: "", render: (o: any) => !E ? null : o.channel === "own_delivery" ? (
            <span className="flex gap-2">{!o.rider && <button className="btn !py-1" onClick={() => setDlg({ k: "rider", o })}>Assign rider</button>}{o.delivery_status === "assigned" && <button className="btn !py-1" onClick={() => act(() => rpc("delivery.status", { orderId: o.id, status: "out" }), "Out for delivery")}><Bike size={13} />Out</button>}{o.delivery_status === "out" && <button className="btn !py-1" onClick={() => setDlg({ k: "delivered", o })}>Delivered</button>}{o.delivery_status === "delivered" && !o.settled_shift_id && <button className="btn !py-1" onClick={() => act(() => rpc("delivery.settleCash", { orderId: o.id }), "Rider cash settled into the shift")}>Settle rider cash {inr(o.cash_collected)}</button>}</span>
          ) : <span className="flex gap-2">{o.platform_status === "accepted" && <button className="btn !py-1" onClick={() => act(() => rpc("delivery.progress", { orderId: o.id, status: "ready" }), "Marked ready")}>Food ready</button>}{o.platform_status === "ready" && <button className="btn !py-1" onClick={() => act(() => rpc("delivery.progress", { orderId: o.id, status: "picked_up" }), "Picked up by rider")}>Picked up</button>}<button className="btn !py-1" onClick={() => setDlg({ k: "issue", o })}>Log issue</button></span> }]} /></>}
      {tab === "stores" && <>
        <div className="grid gap-4 md:grid-cols-2 mb-5">{d.stores.map((s: any) => <section key={s.id} className="card p-5"><div className="flex items-center gap-2 mb-2"><h2 className="t-h2 capitalize flex-1">{s.platform}</h2><Pill tone={s.store_on ? "success" : "danger"}>{s.store_on ? "Store on" : "Store off"}</Pill></div>
          <p className="t-small mb-3">Auto accept {s.auto_accept ? "on" : "off"} · accept within {s.accept_secs}s</p>
          {A ? <div className="flex flex-wrap gap-2"><button className="btn" onClick={() => act(() => rpc("delivery.platform", { branchId, platform: s.platform, storeOn: !s.store_on }), `${s.platform} store ${s.store_on ? "switched off" : "switched on"}`)}><Power size={14} />{s.store_on ? "Switch off" : "Switch on"}</button><button className="btn" onClick={() => act(() => rpc("delivery.platform", { branchId, platform: s.platform, autoAccept: !s.auto_accept }))}>{s.auto_accept ? "Turn off auto accept" : "Turn on auto accept"}</button></div> : <p className="t-small">Needs delivery admin rights.</p>}</section>)}</div>
        <h2 className="t-h3 mb-2">Menu changes waiting to reach the platforms</h2>
        <DataTable rows={d.syncQueue} empty="Nothing waiting. Platform menus are up to date." cols={[{ key: "item", label: "Item" }, { key: "platform", label: "Platform" }, { key: "available", label: "Change", render: (r: any) => (r.available ? "Available" : "Out of stock") }, { key: "requested_at", label: "Requested", render: (r: any) => dt(r.requested_at) }]} />
        {A && <button className="btn mt-3" onClick={() => act(async () => { const r = await rpc("delivery.sync"); if (r.note) throw new Error(r.note); }, "Menu changes pushed to the platforms")}>Push changes now</button>}</>}
      {tab === "zones" && <>{A && <button className="btn btn-primary mb-3" onClick={() => setDlg({ k: "zone" })}>Add zone</button>}<DataTable rows={d.zones} empty="No delivery zones." cols={[{ key: "name", label: "Zone" }, { key: "max_km", label: "Up to km", right: true }, { key: "charge", label: "Charge", right: true, render: (r: any) => inr(r.charge) }]} /></>}
      {tab === "issues" && <DataTable rows={d.issues} empty="No issues logged." cols={[{ key: "at", label: "When", render: (r: any) => dt(r.at) }, { key: "ext_ref", label: "Order" }, { key: "kind", label: "Issue" }, { key: "detail", label: "Detail" }]} />}
      {tab === "reports" && (rep.data ? <DataTable rows={rep.data.byPlatform} empty="No delivery orders in the last 30 days." cols={[{ key: "channel", label: "Platform" }, { key: "orders", label: "Orders", right: true }, { key: "value", label: "Value", right: true, render: (r: any) => inr(r.value) }, { key: "cancelled", label: "Rejected or cancelled", right: true }, { key: "avg_accept_secs", label: "Average accept (s)", right: true }]} /> : <Loading />)}

      {dlg?.k === "incoming" && <FormDialog title="Log a platform order" submit="Receive order" onClose={() => setDlg(null)} fields={[{ key: "platform", label: "Platform", type: "select", required: true, options: [{ v: "swiggy", l: "Swiggy" }, { v: "zomato", l: "Zomato" }], half: true }, { key: "extRef", label: "Platform order ID", required: true, half: true }, { key: "code", label: "Item short code", required: true, half: true, hint: "For example MD" }, { key: "qty", label: "Quantity", type: "number", min: 1, required: true, half: true }, { key: "address", label: "Customer address" }]} onSubmit={async (v) => { await rpc("delivery.receive", { branchId, platform: v.platform, extRef: v.extRef, items: [{ shortCode: v.code, qty: v.qty }], address: v.address }); await b.reload(); }} />}
      {dlg?.k === "accept" && <FormDialog title={`Accept ${dlg.o.ext_ref}`} submit="Accept and print KOT" onClose={() => setDlg(null)} fields={[{ key: "prep", label: "Preparation time in minutes", type: "number", min: 5, max: 90, required: true }]} initial={{ prep: 20 }} onSubmit={async (v) => { await rpc("delivery.accept", { orderId: dlg.o.id, prepMinutes: v.prep }); await b.reload(); }} />}
      {dlg?.k === "reject" && <FormDialog title={`Reject ${dlg.o.ext_ref}`} submit="Reject order" onClose={() => setDlg(null)} fields={[{ key: "reason", label: "Reason", required: true, type: "select", options: ["Item out of stock", "Kitchen too busy", "Store closing", "Other"].map((x) => ({ v: x, l: x })) }]} onSubmit={async (v) => { await rpc("delivery.reject", { orderId: dlg.o.id, reason: v.reason }); await b.reload(); }} />}
      {dlg?.k === "rider" && <FormDialog title="Assign rider" onClose={() => setDlg(null)} fields={[{ key: "riderId", label: "Rider", type: "select", required: true, options: d.riders.map((r: any) => ({ v: r.id, l: r.name })) }]} onSubmit={async (v) => { await rpc("delivery.rider", { orderId: dlg.o.id, riderId: v.riderId }); await b.reload(); }} />}
      {dlg?.k === "delivered" && <FormDialog title="Delivered" submit="Mark delivered" onClose={() => setDlg(null)} fields={[{ key: "cash", label: "Cash collected from the customer", type: "number", min: 0, required: true, hint: "Enter 0 if the customer paid online." }]} initial={{ cash: dlg.o.total }} onSubmit={async (v) => { await rpc("delivery.status", { orderId: dlg.o.id, status: "delivered", cashCollected: v.cash }); await b.reload(); }} />}
      {dlg?.k === "issue" && <FormDialog title="Log an issue" onClose={() => setDlg(null)} fields={[{ key: "kind", label: "Issue", type: "select", required: true, options: ["Missing item", "Wrong item", "Late pickup", "Quality complaint", "Rider issue"].map((x) => ({ v: x, l: x })) }, { key: "detail", label: "Details", type: "textarea" }]} onSubmit={async (v) => { await rpc("delivery.issue", { branchId, orderId: dlg.o.id, ...v }); await b.reload(); }} />}
      {dlg?.k === "zone" && <FormDialog title="Add delivery zone" onClose={() => setDlg(null)} fields={[{ key: "name", label: "Zone name", required: true }, { key: "charge", label: "Charge", type: "number", min: 0, required: true, half: true }, { key: "maxKm", label: "Up to km", type: "number", min: 0, half: true }]} onSubmit={async (v) => { await rpc("delivery.zone", { branchId, ...v }); await b.reload(); }} />}
    </>
  );
}
