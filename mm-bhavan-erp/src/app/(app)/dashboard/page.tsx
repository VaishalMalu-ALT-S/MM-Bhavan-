"use client";
import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCheck, Receipt, Utensils, Armchair, ChefHat, Bike, Wallet, Plus, Flame, ArrowRight } from "lucide-react";
import { inr, rpc, useEvents, useLoad, todayIst } from "@/lib/api";
import { DataTable, Empty, Loading, Stat, useApp, useAct } from "@/components/kit";

const hello = () => { const h = ((new Date().getUTCHours() * 60 + new Date().getUTCMinutes() + 330) / 60) % 24; return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

export default function Dashboard() {
  const { branchId, me, can } = useApp();
  const branches = me.branches;
  const [scope, setScope] = useState<"branch" | "all">(branches.length > 1 && can("mis") ? "all" : "branch");
  const [date, setDate] = useState(todayIst());
  const { data: d, error, loading, reload } = useLoad<any>(branchId ? "dashboard.get" : null, { branchId: scope === "branch" ? branchId : undefined, date }, [branchId, scope, date]);
  const { run } = useAct();
  useEvents(["order", "kot", "delivery"], () => reload());
  if (loading) return <Loading />;
  if (!d) return <Loading error={error} retry={reload} />;
  const max = Math.max(1, ...d.hourly.map((h: any) => Math.max(h.today, h.last_week)));
  const topMax = Math.max(1, ...d.top.map((t: any) => Number(t.qty)));
  const where = scope === "all" ? "all your branches" : branches.find((b) => b.id === branchId)?.name;
  const first = me.name.split(" ")[0];
  const isToday = date === todayIst();
  const go = [
    { href: "/pos", label: "New bill", icon: Plus, show: can("pos"), primary: true },
    { href: "/floor", label: "Tables", icon: Armchair, show: can("floor") },
    { href: "/kitchen", label: "Kitchen screen", icon: ChefHat, show: can("kds") },
    { href: "/delivery", label: "Delivery", icon: Bike, show: can("delivery") },
    { href: "/collections", label: "Money received", icon: Wallet, show: can("collections") },
  ].filter((x) => x.show);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="flex-1 min-w-[240px]"><h1 className="t-h1">{hello()}, {first}</h1><p className="text-[14px] text-ink2 mt-1">Here is how {where} {isToday ? "is doing today" : `did on ${date}`}.</p></div>
        {branches.length > 1 && <select className="field !w-auto font-semibold" value={scope} onChange={(e) => setScope(e.target.value as any)} aria-label="Which branches"><option value="all">All branches</option><option value="branch">This branch only</option></select>}
        <input className="field !w-auto font-semibold" type="date" value={date} max={todayIst()} onChange={(e) => setDate(e.target.value || todayIst())} aria-label="Date" />
      </div>

      {d.alerts.length > 0 && <section className="mb-5 grid gap-2" aria-label="Needs your attention">
        {d.alerts.map((a: any) => <div key={a.id} className="flex items-center gap-3 rounded-2xl px-4 py-3 text-[13.5px] bg-surface border" style={{ borderColor: a.severity === "high" ? "var(--danger)" : "var(--warning)" }}>
          <span className="w-8 h-8 rounded-xl grid place-items-center shrink-0" style={{ background: a.severity === "high" ? "var(--danger-soft)" : "var(--warning-soft)", color: a.severity === "high" ? "var(--danger)" : "var(--warning)" }}><AlertTriangle size={16} /></span>
          <span className="flex-1 font-semibold">{a.message}{a.branch ? ` (${a.branch})` : ""}</span>
          <button className="btn !py-1.5 !text-[13px]" onClick={() => run(async () => { await rpc("dashboard.ack", { id: a.id }); reload(); }, "Marked as seen")}><CheckCheck size={14} />Mark as seen</button></div>)}
      </section>}

      <section className="hero p-7 mb-5 grid gap-6 lg:grid-cols-[1.2fr_1fr] items-center" aria-label="Sales today">
        {d.money ? <div>
          <div className="text-[14px] font-medium text-white/75">{isToday ? "Sales so far today" : "Sales that day"}</div>
          <div className="t-display !text-[56px] mt-2 num">{inr(d.sales.net_sales)}</div>
          <div className="text-[15px] text-white/80 mt-2"><span className="hl-chip font-semibold">{d.sales.bills} {d.sales.bills === 1 ? "bill" : "bills"}</span> with an average of {inr(d.sales.avgBill)}</div>
        </div> : <div><div className="t-display !text-[36px]">Kitchen and floor</div><p className="text-white/80 mt-2">You can see live numbers here. Sales figures are for managers.</p></div>}
        <ul className="grid gap-3 text-[14.5px]">
          {d.money && <li className="flex items-center gap-3"><span className="w-7 h-7 rounded-full grid place-items-center" style={{ background: "var(--hl)", color: "#15211C" }}><Receipt size={14} /></span>Total billed {inr(d.sales.gross)}, including {inr(d.sales.tax)} GST</li>}
          {d.money && <li className="flex items-center gap-3"><span className="w-7 h-7 rounded-full grid place-items-center" style={{ background: "var(--hl)", color: "#15211C" }}><Flame size={14} /></span>{inr(d.sales.discounts)} given as discounts</li>}
          <li className="flex items-center gap-3"><span className="w-7 h-7 rounded-full grid place-items-center" style={{ background: "var(--hl)", color: "#15211C" }}><Utensils size={14} /></span>{d.sales.covers} guests seated for dine in</li>
        </ul>
      </section>

      <div className="flex flex-wrap gap-4 mb-5">
        <Stat label="TABLES IN USE" icon={<Armchair size={18} />} value={`${d.live.occupied} of ${d.live.tables}`} sub={d.live.tables ? `${Math.round((d.live.occupied / d.live.tables) * 100)}% full` : undefined} />
        <Stat label="BEING COOKED" icon={<ChefHat size={18} />} value={String(d.live.in_kitchen)} sub={d.live.delayed ? `${d.live.delayed} running late` : "All on time"} tone={d.live.delayed ? "danger" : undefined} />
        <Stat label="DELIVERIES WAITING" icon={<Bike size={18} />} value={String(d.live.deliveries_pending)} sub={d.live.deliveries_pending ? "Needs a rider or an update" : "Nothing waiting"} />
        {d.money && <Stat label="AVERAGE BILL" icon={<Receipt size={18} />} value={inr(d.sales.avgBill)} sub={`${d.sales.bills} ${d.sales.bills === 1 ? "bill" : "bills"}`} />}
      </div>

      {go.length > 0 && <div className="flex flex-wrap gap-3 mb-6" aria-label="Quick actions">
        {go.map((g) => <Link key={g.href} href={g.href} className={`btn press ${g.primary ? "btn-primary" : ""}`}><g.icon size={16} />{g.label}</Link>)}
      </div>}

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        {d.money && <section className="card p-6" aria-label="Sales by hour">
          <div className="flex items-start"><div className="flex-1"><h2 className="t-h2">Sales by hour</h2><p className="text-[13px] text-ink2 mt-0.5">This day against the same day last week</p></div>
            <div className="flex gap-4 text-[12.5px] text-ink2"><span><i className="inline-block w-2.5 h-2.5 rounded-full mr-1.5" style={{ background: "var(--primary)" }} />This day</span><span><i className="inline-block w-2.5 h-2.5 rounded-full mr-1.5" style={{ background: "#D9CFA8" }} />Last week</span></div></div>
          <div className="flex items-end gap-2 h-48 mt-6" role="img" aria-label="Sales for each hour of the day">
            {d.hourly.map((h: any) => <div key={h.hr} className="flex-1 flex flex-col items-center justify-end gap-1.5 h-full" title={`${h.hr}:00  this day ${inr(h.today)}, last week ${inr(h.last_week)}`}>
              <div className="w-full flex items-end gap-[3px] flex-1">
                <div className="flex-1 rounded-t-md" style={{ height: `${(h.today / max) * 100}%`, background: "var(--primary)", minHeight: h.today ? 4 : 0 }} />
                <div className="flex-1 rounded-t-md" style={{ height: `${(h.last_week / max) * 100}%`, background: "#D9CFA8", minHeight: h.last_week ? 4 : 0 }} /></div>
              <span className="text-[11px] text-ink3 num">{h.hr}</span></div>)}
          </div>
        </section>}
        <section className="card p-6" aria-label="Best sellers"><h2 className="t-h2">Best sellers</h2><p className="text-[13px] text-ink2 mt-0.5 mb-4">What people ordered most</p>
          {!d.top.length ? <Empty text="No sales yet for this day." /> : <ol className="grid gap-3.5">{d.top.map((t: any, i: number) => <li key={t.name}>
            <div className="flex items-center gap-3 text-[14px]"><span className="w-5 text-ink3 num font-semibold">{i + 1}</span><span className="flex-1 font-semibold">{t.name}</span><span className="num text-ink2">{t.qty} sold</span>{d.money && <span className="num font-bold w-20 text-right">{inr(t.value)}</span>}</div>
            <div className="ml-8 mt-1.5 h-1.5 rounded-full bg-[#EFECE2]"><div className="h-full rounded-full" style={{ width: `${(Number(t.qty) / topMax) * 100}%`, background: i < 3 ? "var(--primary)" : "#9DBFAF" }} /></div></li>)}</ol>}
        </section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2 mt-5">
        {d.comparison.length > 0 && <section><h2 className="t-h2 mb-3">Branch by branch</h2><DataTable rows={d.comparison} cols={[{ key: "name", label: "Branch" }, { key: "bills", label: "Bills", right: true }, { key: "net_sales", label: "Sales", right: true, render: (r: any) => inr(r.net_sales) }]} /></section>}
        <section><div className="flex items-center mb-3"><h2 className="t-h2 flex-1">Running low</h2>{can("inventory") && <Link href="/inventory" className="text-[13px] font-semibold flex items-center gap-1" style={{ color: "var(--primary)" }}>See all stock <ArrowRight size={14} /></Link>}</div>
          <DataTable rows={d.low} empty="Everything is above its reorder level." cols={[{ key: "name", label: "Item" }, { key: "branch", label: "Branch" }, { key: "qty", label: "Left", right: true, render: (r: any) => `${Number(r.qty).toFixed(1)} ${r.unit ?? ""}` }]} /></section>
      </div>
      {d.pick && <p className="text-[13px] text-ink2 mt-6">Today&apos;s special is <b>{d.pick.name_en}</b> at {inr(d.pick.price)}. <Link href="/menu" className="underline">Change it in Menu</Link></p>}
    </>
  );
}
