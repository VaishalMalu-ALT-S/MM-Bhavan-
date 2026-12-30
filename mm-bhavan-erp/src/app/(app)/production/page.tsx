"use client";
import { useState } from "react";
import { Factory, PackageCheck, ShieldCheck, Truck } from "lucide-react";
import { inr, rpc, useLoad, dt, todayIst } from "@/lib/api";
import { DataTable, FormDialog, Loading, Pill, Seg, Status, useApp, useAct, opts } from "@/components/kit";
import { PageHeader } from "@/components/ui";

export default function Production() {
  const { can, toast } = useApp();
  const [tab, setTab] = useState<"plan" | "batches" | "reports">("plan"); const [date, setDate] = useState(todayIst());
  const stores = useLoad<any[]>("inventory.stores", {}, []);
  const mats = useLoad<any[]>("inventory.materials", {}, []);
  const plans = useLoad<any[]>(tab === "plan" ? "production.plans" : null, { date }, [tab, date]);
  const batches = useLoad<any[]>(tab === "batches" ? "production.batches" : null, {}, [tab]);
  const rep = useLoad<any>(tab === "reports" ? "production.reports" : null, {}, [tab]);
  const [dlg, setDlg] = useState<any>(null); const { run } = useAct(); const E = can("production", "E");
  const semi = (mats.data ?? []).filter((m) => m.semi_finished);
  const kitchens = (stores.data ?? []).filter((s) => s.kind === "kitchen" || s.kind === "central");
  return (
    <>
      <PageHeader title="Production" sub="Plan semi finished items such as batter, sambar and chutney, make batches, sign off quality and dispatch to outlets." actions={E && <button className="btn btn-primary" onClick={() => setDlg({ k: "start" })}><Factory size={15} />Start a batch</button>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "plan", label: "Daily plan" }, { id: "batches", label: "Batches" }, { id: "reports", label: "Reports" }]} />

      {tab === "plan" && <>
        <div className="flex flex-wrap items-end gap-3 mb-4"><div><label className="lbl">Date</label><input className="field !w-auto" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          {E && <button className="btn" onClick={() => setDlg({ k: "plan" })}>Build plan from par, indents and advance orders</button>}</div>
        {plans.data ? <DataTable rows={plans.data} empty="No plan for this date. Build one to see what to make." cols={[{ key: "material", label: "Make" }, { key: "store", label: "Store" }, { key: "qty", label: "Quantity", right: true, render: (r: any) => <b>{r.qty} {r.unit}</b> },
          { key: "sources", label: "Why", render: (r: any) => <span className="t-small">Below par {r.sources?.par ?? 0}, indents {r.sources?.indents ?? 0}, advance orders {Math.round((r.sources?.advanceOrders ?? 0) * 100) / 100}</span> },
          { key: "x", label: "", render: (r: any) => (E ? <button className="btn !py-1" onClick={() => setDlg({ k: "start", p: r })}>Start batch</button> : null) }]} /> : <Loading error={plans.error} />}</>}

      {tab === "batches" && (batches.data ? <DataTable rows={batches.data} empty="No batches yet." cols={[{ key: "batch_no", label: "Cooking batch" }, { key: "material", label: "Item" }, { key: "store", label: "Store" }, { key: "expected_yield", label: "Expected", right: true, render: (r: any) => `${r.expected_yield} ${r.unit}` },
        { key: "actual_yield", label: "Actual", right: true, render: (r: any) => (r.actual_yield != null ? `${r.actual_yield} ${r.unit}` : "") }, { key: "variance_pct", label: "Difference", right: true, render: (r: any) => (r.variance_pct != null ? <span style={{ color: Math.abs(r.variance_pct) > 5 ? "var(--danger)" : undefined }}>{r.variance_pct}%</span> : "") },
        { key: "unit_cost", label: "Cost per unit", right: true, render: (r: any) => (r.unit_cost != null ? inr(r.unit_cost, 2) : "") }, { key: "use_by", label: "Use by", render: (r: any) => (r.use_by ? (r.expired ? <Pill tone="danger">Expired</Pill> : dt(r.use_by)) : "") },
        { key: "status", label: "Status", render: (r: any) => <><Status v={r.status} />{r.status === "closed" && (r.qc_signed_by ? <Pill tone="success">QC passed</Pill> : <Pill tone="warning">QC pending</Pill>)}</> },
        { key: "x", label: "", render: (r: any) => !E ? null : r.status === "open" ? <button className="btn btn-primary !py-1" onClick={() => setDlg({ k: "close", b: r })}><PackageCheck size={13} />Close batch</button>
          : r.status === "closed" && !r.qc_signed_by ? <button className="btn !py-1" onClick={() => setDlg({ k: "qc", b: r })}><ShieldCheck size={13} />Quality sign-off</button>
          : r.status === "closed" && !r.expired ? <button className="btn !py-1" onClick={() => setDlg({ k: "dispatch", b: r })}><Truck size={13} />Dispatch</button> : null }]} /> : <Loading error={batches.error} />)}

      {tab === "reports" && (rep.data ? <div className="grid gap-5">
        <section><h2 className="t-h3 mb-2">Made against plan</h2><DataTable rows={rep.data.vsPlan} empty="No plans yet." cols={[{ key: "plan_date", label: "Date" }, { key: "name", label: "Item" }, { key: "planned", label: "Planned", right: true }, { key: "made", label: "Made", right: true }]} /></section>
        <section><h2 className="t-h3 mb-2">Yield variance by item</h2><DataTable rows={rep.data.yield} empty="No closed batches." cols={[{ key: "name", label: "Item" }, { key: "batches", label: "Batches", right: true }, { key: "avg_variance", label: "Average variance", right: true, render: (r: any) => `${Math.round(r.avg_variance * 10) / 10}%` }]} /></section>
        <section><h2 className="t-h3 mb-2">Dispatch challans</h2><DataTable rows={rep.data.dispatch} empty="Nothing dispatched." cols={[{ key: "no", label: "Challan" }, { key: "to_store", label: "To" }, { key: "lines", label: "Items" }, { key: "sent_at", label: "Sent", render: (r: any) => dt(r.sent_at) }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> }]} /></section></div> : <Loading error={rep.error} />)}

      {dlg?.k === "plan" && <FormDialog title="Build the plan" submit="Build" initial={{ storeId: kitchens[0]?.id }} onClose={() => setDlg(null)} fields={[{ key: "storeId", label: "Production store", type: "select", required: true, options: opts(kitchens.length ? kitchens : stores.data) }]} onSubmit={async (v) => { const r = await rpc("production.plan", { storeId: v.storeId, date }); plans.reload(); toast(r.length ? `Plan built: ${r.length} items to make` : "Everything is at par. Nothing to make."); }} />}
      {dlg?.k === "start" && <FormDialog title="Start a batch" submit="Start" initial={{ storeId: dlg.p?.store_id ?? kitchens[0]?.id, materialId: dlg.p?.material_id, expectedYield: dlg.p?.qty }} onClose={() => setDlg(null)} fields={[{ key: "storeId", label: "Production store", type: "select", required: true, options: opts(kitchens.length ? kitchens : stores.data) }, { key: "materialId", label: "Item to make", type: "select", required: true, options: opts(semi) }, { key: "expectedYield", label: "Expected yield", type: "number", min: 0.001, step: 0.001, required: true, hint: "Ingredients are deducted from the recipe when the batch closes." }]}
        onSubmit={async (v) => { await rpc("production.start", { ...v, planId: dlg.p?.id }); batches.reload(); toast("Batch started"); }} />}
      {dlg?.k === "close" && <FormDialog title={`Close ${dlg.b.batch_no}`} submit="Close batch" initial={{ actualYield: dlg.b.expected_yield, useByHours: 24 }} onClose={() => setDlg(null)} fields={[{ key: "actualYield", label: `Actual yield (${dlg.b.unit})`, type: "number", min: 0.001, step: 0.001, required: true, hint: `Expected ${dlg.b.expected_yield}` }, { key: "useByHours", label: "Safe to use for (hours)", type: "number", min: 1, max: 240, required: true }]} onSubmit={async (v) => { const r = await rpc("production.close", { batchId: dlg.b.id, ...v }); batches.reload(); toast(`Batch closed. Cost ${inr(r.unitCost ?? r.unit_cost ?? 0, 2)} per ${dlg.b.unit}`); }} />}
      {dlg?.k === "qc" && <FormDialog title={`Quality sign-off · ${dlg.b.batch_no}`} submit="Sign off" onClose={() => setDlg(null)} fields={[{ key: "taste", label: "Taste is correct", type: "checkbox" }, { key: "consistency", label: "Consistency is correct", type: "checkbox" }, { key: "temperature", label: "Temperature in degrees C", type: "number", min: -30, max: 120 }, { key: "note", label: "Note" }]} onSubmit={async (v) => { await rpc("production.qc", { batchId: dlg.b.id, taste: !!v.taste, consistency: !!v.consistency, temperature: v.temperature, note: v.note }); batches.reload(); toast("Quality signed off. The batch can be dispatched."); }} />}
      {dlg?.k === "dispatch" && <FormDialog title={`Dispatch ${dlg.b.batch_no}`} submit="Create challan" onClose={() => setDlg(null)} initial={{ qty: dlg.b.actual_yield }} fields={[{ key: "toStoreId", label: "Send to", type: "select", required: true, options: (stores.data ?? []).filter((s) => s.id !== dlg.b.store_id).map((s) => ({ v: s.id, l: `${s.branch} · ${s.name}` })) }, { key: "qty", label: `Quantity (${dlg.b.unit})`, type: "number", min: 0.001, step: 0.001, required: true }]} onSubmit={async (v) => { const r = await rpc("production.dispatch", { batchId: dlg.b.id, ...v }); batches.reload(); toast(`Challan ${r.no ?? ""} created. The outlet confirms receipt.`); }} />}
    </>
  );
}
