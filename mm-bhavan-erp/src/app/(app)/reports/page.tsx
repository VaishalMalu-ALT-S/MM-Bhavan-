"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Printer, Save, Trash2 } from "lucide-react";
import { inr, rpc, useLoad, dd, todayIst } from "@/lib/api";
import { DataTable, Empty, Loading, Modal, Seg, Stat, useApp, useAct } from "@/components/kit";
import { PageHeader } from "@/components/ui";
import OrderDetail from "@/components/OrderDetail";

const fmt = (c: { type?: string }, v: any) => v == null || v === "" ? "" : c.type === "money" ? inr(Number(v), 2) : c.type === "pct" ? `${v}%` : c.type === "date" ? dd(v) : c.type === "num" ? Number(v).toLocaleString("en-IN") : String(v);
const daysAgo = (n: number) => { const d = new Date(Date.now() + 19800000 - n * 86400000); return d.toISOString().slice(0, 10); };

export default function Reports() { return <Suspense fallback={<Loading />}><Inner /></Suspense>; }

function Inner() {
  const { branchId, me, toast } = useApp(); const router = useRouter(); const sp = useSearchParams();
  const cat = useLoad<any[]>("mis.catalog", {}, []);
  const [key, setKey] = useState(sp.get("r") ?? "sales_summary"); const [from, setFrom] = useState(daysAgo(6)); const [to, setTo] = useState(todayIst()); const [scope, setScope] = useState<"mine" | "all">("all"); const [channel, setChannel] = useState("");
  const [run, setRun] = useState(0);
  const params = { report: key, branchId: scope === "all" ? undefined : branchId, from, to, channel: channel || undefined };
  const res = useLoad<any>(cat.data ? "mis.run" : null, params, [key, from, to, scope, branchId, channel, run, !!cat.data]);
  const views = useLoad<any[]>("mis.views", { scope: key }, [key, run]);
  const [open, setOpen] = useState<string | null>(null); const [drill, setDrill] = useState<any>(null); const [name, setName] = useState(""); const [saving, setSaving] = useState(false); const { run: act } = useAct();
  const areas = useMemo(() => { const m = new Map<string, any[]>(); (cat.data ?? []).forEach((r) => m.set(r.area, [...(m.get(r.area) ?? []), r])); return [...m]; }, [cat.data]);
  useEffect(() => { if (cat.data && !cat.data.find((r) => r.key === key)) setKey(cat.data[0]?.key); }, [cat.data, key]);
  const qs = new URLSearchParams({ report: key, from, to, ...(scope === "mine" && branchId ? { branchId } : {}), ...(channel ? { channel } : {}) }).toString();
  const r = res.data; const hasBill = r?.columns?.some((c: any) => c.key === "bill_no");
  return (
    <>
      <PageHeader title="Reports" sub="One definition of sales across the dashboard and every report. Figures reflect only the branches you can access." actions={<><a className="btn" href={`/api/export/report?${qs}&format=xlsx`} download><Download size={15} />Excel</a><a className="btn" href={`/api/export/report?${qs}&format=print`} target="_blank" rel="noreferrer"><Printer size={15} />Print or PDF</a></>} />
      {!cat.data ? <Loading error={cat.error} retry={cat.reload} /> : <div className="grid gap-5 lg:grid-cols-[230px_minmax(0,1fr)] items-start">
        <nav className="hidden lg:block card p-2 lg:sticky lg:top-4 max-h-[78vh] overflow-auto" aria-label="Report list">{areas.map(([a, rs]) => <div key={a} className="mb-2"><div className="lbl px-2 pt-2">{a}</div>{rs.map((x) => <button key={x.key} className={`w-full text-left px-3 py-2 rounded-xl text-[13px] press ${x.key === key ? "bg-primary text-white font-bold" : "hover:bg-alt"}`} onClick={() => { setKey(x.key); router.replace(`/reports?r=${x.key}`); }}>{x.title}</button>)}</div>)}</nav>
        <section className="min-w-0">
          <div className="lg:hidden mb-3"><label className="lbl" htmlFor="rp">Report</label><select id="rp" className="field" value={key} onChange={(e) => { setKey(e.target.value); router.replace(`/reports?r=${e.target.value}`); }}>{areas.map(([a, rs]) => <optgroup key={a} label={a}>{rs.map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}</optgroup>)}</select></div>
          <div className="card p-4 mb-4 flex flex-wrap items-end gap-3">
            <div><label className="lbl" htmlFor="f">From</label><input id="f" className="field !w-auto" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
            <div><label className="lbl" htmlFor="t">To</label><input id="t" className="field !w-auto" type="date" value={to} min={from} max={todayIst()} onChange={(e) => setTo(e.target.value)} /></div>
            <div className="flex flex-wrap gap-1">{[["Today", 0, 0], ["Yesterday", 1, 1], ["7 days", 6, 0], ["30 days", 29, 0]].map(([l, a, b]) => <button key={l as string} className="btn !py-1.5" onClick={() => { setFrom(daysAgo(a as number)); setTo(daysAgo(b as number)); }}>{l}</button>)}</div>
            <div><label className="lbl" htmlFor="s">Branches</label><select id="s" className="field !w-auto" value={scope} onChange={(e) => setScope(e.target.value as any)}><option value="all">All I can access ({me.branches.length})</option><option value="mine">Selected branch only</option></select></div>
            <div><label className="lbl" htmlFor="c">Channel</label><select id="c" className="field !w-auto" value={channel} onChange={(e) => setChannel(e.target.value)}><option value="">All</option>{["dine_in", "takeaway", "own_delivery", "swiggy", "zomato", "advance"].map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}</select></div>
          </div>
          <div className="flex flex-wrap items-center gap-2 mb-3">{views.data?.map((v) => <span key={v.id} className="inline-flex items-center rounded-full bg-alt text-[13px]"><button className="px-3 py-1.5 press" onClick={() => { const f = v.filters ?? {}; if (f.from) setFrom(f.from); if (f.to) setTo(f.to); setChannel(f.channel ?? ""); setScope(f.scope ?? "all"); }}>{v.name}</button><button className="px-2 py-1.5" aria-label={`Delete view ${v.name}`} onClick={() => act(async () => { await rpc("mis.deleteView", { id: v.id }); setRun((x) => x + 1); })}><Trash2 size={12} /></button></span>)}
            <button className="btn !py-1.5" onClick={() => setSaving(true)}><Save size={14} />Save this view</button></div>
          {res.loading && !r ? <Loading /> : res.error ? <Loading error={res.error} retry={res.reload} /> : r && <>
            <div className="flex items-baseline gap-3 mb-2"><h2 className="t-h2">{r.title}</h2><span className="t-small">{dd(r.from)} to {dd(r.to)} · {r.ms} ms</span></div>
            {r.total && <div className="flex flex-wrap gap-3 mb-3">{r.columns.filter((c: any) => r.total[c.key] != null && c.type !== "text").slice(0, 5).map((c: any) => <Stat key={c.key} label={c.label.toUpperCase()} value={fmt(c, r.total[c.key])} />)}</div>}
            <DataTable dense rows={r.rows} empty="Nothing in this period." onRow={hasBill ? (row: any) => row.order_id ? setOpen(row.order_id) : undefined : (key === "sales_summary" || key === "daily_sales") ? async (row: any) => { const d = row.d ?? row.date; if (d) setDrill(await rpc("mis.drill", { date: d, branchId: params.branchId, channel: channel || undefined })); } : undefined}
              cols={r.columns.map((c: any) => ({ key: c.key, label: c.label, right: ["money", "num", "pct"].includes(c.type), render: (row: any) => fmt(c, row[c.key]) }))} />
            {hasBill && <p className="t-small mt-2">Select a bill to see its items, payments and timeline.</p>}
            {r.rows.length >= 500 && <p className="t-small mt-2">Showing the first 500 rows. Export to Excel for everything.</p>}</>}
        </section></div>}
      {saving && <Modal title="Save this view" small onClose={() => setSaving(false)}><label className="lbl" htmlFor="vn">Name</label><input id="vn" className="field" value={name} onChange={(e) => setName(e.target.value)} autoFocus /><div className="flex justify-end gap-2 mt-4"><button className="btn" onClick={() => setSaving(false)}>Cancel</button><button className="btn btn-primary" disabled={!name.trim()} onClick={() => act(async () => { await rpc("mis.saveView", { scope: key, name, filters: { from, to, channel, scope } }); setSaving(false); setName(""); setRun((x) => x + 1); }, "View saved")}>Save</button></div></Modal>}
      {drill && <Modal title={`Bills · ${dd(drill.from)}`} wide onClose={() => setDrill(null)}><div className="flex gap-3 mb-3"><Stat label="BILLS" value={String(drill.rows.length)} /><Stat label="NET" value={inr(drill.net, 2)} /><Stat label="TOTAL" value={inr(drill.total, 2)} /></div><div className="max-h-[50vh] overflow-auto"><DataTable dense rows={drill.rows} onRow={(x: any) => x.id && setOpen(x.id)} cols={[{ key: "bill_no", label: "Bill" }, { key: "channel", label: "Channel", render: (x: any) => String(x.channel).replace(/_/g, " ") }, { key: "taxable", label: "Net", right: true, render: (x: any) => inr(x.taxable, 2) }, { key: "total", label: "Total", right: true, render: (x: any) => inr(x.total, 2) }]} /></div></Modal>}
      {open && <OrderDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
