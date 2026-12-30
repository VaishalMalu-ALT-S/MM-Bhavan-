"use client";
import { useState } from "react";
import { Download, ShieldX, Search } from "lucide-react";
import { inr, rpc, useLoad, dt, dd } from "@/lib/api";
import { Confirm, DataTable, FormDialog, Loading, Modal, Seg, Stat, useApp, useAct, Pill, Empty } from "@/components/kit";
import { PageHeader } from "@/components/ui";

export default function Customers() {
  const { can, toast } = useApp();
  const [tab, setTab] = useState<"list" | "marketing" | "reports">("list"); const [q, setQ] = useState(""); const [tag, setTag] = useState("");
  const list = useLoad<any[]>(tab === "list" ? "customer.list" : null, { q: q || undefined, tag: tag || undefined }, [q, tag, tab]);
  const mk = useLoad<any[]>(tab === "marketing" ? "customer.marketing" : null, { tag: tag || undefined }, [tab, tag]);
  const rep = useLoad<any>(tab === "reports" ? "customer.reports" : null, {}, [tab]);
  const [pick, setPick] = useState<string | null>(null); const [dlg, setDlg] = useState<any>(null);
  const E = can("customers", "E");
  return (
    <>
      <PageHeader title="Customers" sub="One record per mobile number. Marketing goes only to guests who opted in." actions={E && <button className="btn btn-primary" onClick={() => setDlg({ k: "edit" })}>Add customer</button>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "list", label: "All customers" }, { id: "marketing", label: "Marketing list" }, { id: "reports", label: "Insights" }]} />
      {tab !== "reports" && <div className="flex flex-wrap gap-2 mb-4"><div className="relative w-full min-[520px]:w-auto"><Search size={14} className="absolute left-3 top-3.5 text-ink3" /><input className="field !pl-8 !w-full min-[520px]:!w-64" placeholder="Name or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" /></div><input className="field !w-full min-[520px]:!w-40" placeholder="Tag" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Filter by tag" /></div>}
      {tab === "list" && (list.data ? <DataTable rows={list.data} onRow={(r) => setPick(r.id)} empty="No customers yet. They are added at billing." cols={[{ key: "name", label: "Name", render: (r: any) => r.name || "Guest" }, { key: "phone", label: "Phone" }, { key: "visits", label: "Visits", right: true }, { key: "total_spend", label: "Spend", right: true, render: (r: any) => inr(r.total_spend) }, { key: "points", label: "Points", right: true }, { key: "tags", label: "Tags", render: (r: any) => (r.tags ?? []).map((t: string) => <Pill key={t}>{t}</Pill>) }, { key: "c", label: "Marketing", render: (r: any) => (r.consent_marketing ? <Pill tone="success">Opted in</Pill> : <Pill tone="warning">No consent</Pill>) }]} /> : <Loading error={list.error} />)}
      {tab === "marketing" && (mk.data ? <><p className="t-small mb-3">{mk.data.length} guests have opted in. Opt-outs take effect immediately.</p><DataTable rows={mk.data} empty="Nobody has opted in yet." cols={[{ key: "name", label: "Name" }, { key: "phone", label: "Phone" }, { key: "birthday", label: "Birthday", render: (r: any) => dd(r.birthday) }, { key: "tags", label: "Tags", render: (r: any) => (r.tags ?? []).join(", ") }]} /></> : <Loading />)}
      {tab === "reports" && (rep.data ? <>
        <div className="flex flex-wrap gap-3 mb-4"><Stat label="NEW GUESTS" value={String(rep.data.newVsRepeat.fresh)} /><Stat label="REPEAT GUESTS" value={String(rep.data.newVsRepeat.repeat)} /><Stat label="POINTS OUTSTANDING" value={String(rep.data.pointsOutstanding)} /></div>
        <div className="grid gap-4 lg:grid-cols-2"><section><h2 className="t-h3 mb-2">Top guests</h2><DataTable rows={rep.data.top} cols={[{ key: "name", label: "Name", render: (r: any) => r.name || r.phone }, { key: "visits", label: "Visits", right: true }, { key: "total_spend", label: "Spend", right: true, render: (r: any) => inr(r.total_spend) }]} /></section>
          <section><h2 className="t-h3 mb-2">Feedback by branch</h2><DataTable rows={rep.data.feedback} empty="No feedback yet." cols={[{ key: "branch", label: "Branch" }, { key: "score", label: "Average", right: true }, { key: "n", label: "Responses", right: true }]} /></section></div></> : <Loading error={rep.error} />)}

      {pick && <Profile id={pick} onClose={() => setPick(null)} onEdit={(c) => { setPick(null); setDlg({ k: "edit", c }); }} onChanged={list.reload} />}
      {dlg?.k === "edit" && <FormDialog title={dlg.c ? "Edit customer" : "Add customer"} initial={{ ...(dlg.c ?? {}), tags: (dlg.c?.tags ?? []).join(", "), birthday: dd(dlg.c?.birthday), anniversary: dd(dlg.c?.anniversary), consent: dlg.c?.consent_marketing }} onClose={() => setDlg(null)} fields={[
        { key: "name", label: "Name", half: true }, { key: "phone", label: "Mobile", type: "tel", required: true, pattern: /^[6-9]\d{9}$/, patternMsg: "Enter a 10 digit mobile number", half: true }, { key: "email", label: "Email", half: true }, { key: "diet", label: "Diet", type: "select", options: [{ v: "veg", l: "Vegetarian" }, { v: "jain", l: "Jain" }], half: true },
        { key: "birthday", label: "Birthday", type: "date", half: true }, { key: "anniversary", label: "Anniversary", type: "date", half: true }, { key: "tags", label: "Tags (comma separated)" }, { key: "consent", label: "Guest agrees to receive offers and updates", type: "checkbox" }]}
        onSubmit={async (v) => { await rpc("customer.save", { id: dlg.c?.id, ...v, tags: v.tags ? String(v.tags).split(",").map((x: string) => x.trim()).filter(Boolean) : [] }); list.reload(); toast("Customer saved"); }} />}
    </>
  );
}

function Profile({ id, onClose, onEdit, onChanged }: { id: string; onClose: () => void; onEdit: (c: any) => void; onChanged: () => void }) {
  const { can, toast } = useApp(); const p = useLoad<any>("customer.profile", { id }, [id]); const [erase, setErase] = useState(false);
  if (!p.data) return <Modal title="Customer" onClose={onClose}><Loading error={p.error} /></Modal>;
  const c = p.data.customer;
  return <Modal title={c.name || "Guest"} onClose={onClose} wide>
    <div className="flex flex-wrap gap-3 mb-4"><Stat label="PHONE" value={c.phone} /><Stat label="VISITS" value={String(c.visits)} /><Stat label="SPEND" value={inr(c.total_spend)} /><Stat label="POINTS" value={String(c.points)} /></div>
    <div className="grid gap-4 md:grid-cols-2">
      <section><h3 className="t-h3 mb-2">Favourites</h3>{p.data.favourites.length ? p.data.favourites.map((f: any) => <div key={f.name} className="flex text-[13px] py-1"><span className="flex-1">{f.name}</span><span className="num">{f.qty}</span></div>) : <Empty text="No orders yet." />}
        <h3 className="t-h3 mt-4 mb-2">Addresses</h3>{p.data.addresses.length ? p.data.addresses.map((a: any) => <div key={a.id} className="text-[13px] py-1"><b>{a.label}</b> {a.line}</div>) : <p className="t-small">None saved.</p>}</section>
      <section><h3 className="t-h3 mb-2">Recent visits</h3>{p.data.visits.length ? p.data.visits.map((v: any) => <div key={v.id} className="flex text-[13px] py-1"><span className="flex-1">{v.bill_no} · {dt(v.paid_at)}</span><span className="num">{inr(v.total, 2)}</span></div>) : <Empty text="No visits yet." />}
        <h3 className="t-h3 mt-4 mb-2">Points history</h3>{p.data.ledger.map((l: any, i: number) => <div key={i} className="flex text-[13px] py-1"><span className="flex-1 capitalize">{l.kind}</span><span className="num" style={{ color: l.delta < 0 ? "var(--danger)" : "var(--success)" }}>{l.delta > 0 ? "+" : ""}{l.delta}</span></div>)}</section>
    </div>
    <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-line">
      {can("customers", "E") && <button className="btn" onClick={() => onEdit(c)}>Edit</button>}
      {can("customers", "A") && <button className="btn" onClick={async () => { const d = await rpc("customer.export", { id }); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" })); a.download = `customer-${c.phone}.json`; a.click(); }}><Download size={15} />Export data</button>}
      {can("customers", "A") && <button className="btn btn-danger" onClick={() => setErase(true)}><ShieldX size={15} />Erase personal data</button>}
    </div>
    {erase && <FormDialog title="Erase personal data" submit="Erase" onClose={() => setErase(false)} fields={[{ key: "reason", label: "Reason (for example the customer's DPDP request)", required: true }]} onSubmit={async (v) => { await rpc("customer.erase", { id, reason: v.reason }); toast("Personal data erased. Bills are kept for the 8 year record."); onChanged(); onClose(); }} />}
  </Modal>;
}
