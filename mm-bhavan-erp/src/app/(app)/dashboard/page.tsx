"use client";
import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCheck, Armchair, ChefHat, Bike, Wallet, Plus, ArrowRight, TrendingUp, TrendingDown } from "lucide-react";
import { inr, rpc, useEvents, useLoad, todayIst } from "@/lib/api";
import { Empty, Loading, useApp, useAct } from "@/components/kit";

const hello = () => { const h = ((new Date().getUTCHours() * 60 + new Date().getUTCMinutes() + 330) / 60) % 24; return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

const hr12 = (h: number) => `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
function Mini({ label, value, sub }: { label: string; value: string; sub: string }) { return <div><div className="t-small">{label}</div><div className="text-[20px] font-bold num mt-0.5">{value}</div><div className="t-small">{sub}</div></div>; }
function Ring({ pct, big, small }: { pct: number; big: string; small: string }) {
  const r = 46, c = 2 * Math.PI * r, p = Math.min(1, Math.max(0, pct));
  return <div className="relative w-[110px] h-[110px]" role="img" aria-label={`${big} ${small}`}><svg viewBox="0 0 110 110" className="-rotate-90"><circle cx="55" cy="55" r={r} fill="none" stroke="#EEF1EF" strokeWidth="11" /><circle cx="55" cy="55" r={r} fill="none" stroke="var(--primary)" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${c * p} ${c}`} /></svg>
    <div className="absolute inset-0 grid place-content-center text-center"><div className="text-[20px] font-bold num leading-none">{big}</div><div className="t-small mt-1">{small}</div></div></div>;
}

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
  const sumT = d.hourly.reduce((n: number, h: any) => n + Number(h.today), 0), sumL = d.hourly.reduce((n: number, h: any) => n + Number(h.last_week), 0);
  const delta = sumL > 0 ? Math.round(((sumT - sumL) / sumL) * 100) : null;
  const peak = d.hourly.reduce((m: any, h: any) => (Number(h.today) > (m?.today ?? 0) ? h : m), null as any);
  const cmpMax = Math.max(1, ...d.comparison.map((c: any) => Number(c.net_sales)));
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

      <section className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] mb-4" aria-label="Sales today">
        <div className="card p-5 sm:p-6 min-w-0">
          {d.money ? <>
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink2"><Wallet size={16} />{isToday ? "Sales so far today" : "Sales that day"}</div>
            <div className="flex items-end gap-4 flex-wrap mt-1"><div className="t-display !text-[52px] num" style={{ color: "var(--primary)" }}>{inr(d.sales.net_sales)}</div>
              {delta != null && <div className="pb-2 flex items-center gap-1.5 text-[14px] font-semibold" style={{ color: delta >= 0 ? "#1B7A4B" : "#B3261E" }}>{delta >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}{Math.abs(delta)}% {delta >= 0 ? "more" : "less"} than last week</div>}</div>
            <div className="text-[13.5px] text-ink2 mt-1">{d.sales.bills} {d.sales.bills === 1 ? "bill" : "bills"} so far, about {inr(d.sales.avgBill)} each</div>
            <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-line">
              <Mini label="Billed with tax" value={inr(d.sales.gross)} sub={`GST ${inr(d.sales.gross - d.sales.net_sales)}`} />
              <Mini label="Discounts given" value={inr(d.sales.discounts)} sub={d.sales.discounts ? "Money given back" : "None"} />
              <Mini label="Guests seated" value={String(d.sales.covers)} sub="Dine in" />
            </div></> : <div><div className="t-h1">Kitchen and floor</div><p className="text-ink2 mt-2">You can see live numbers here. Sales figures are for managers.</p></div>}
        </div>
        <div className="card p-5 sm:p-6 min-w-0">
          <div className="font-bold text-[15px]">Right now</div>
          <div className="grid grid-cols-[110px_1fr] gap-5 items-center mt-3">
            <Ring pct={d.live.tables ? d.live.occupied / d.live.tables : 0} big={`${d.live.occupied}/${d.live.tables}`} small="tables used" />
            <ul className="grid gap-3 text-[14px]">
              <li className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: d.live.delayed ? "#B3261E" : "#1B7A4B" }} /><b className="num">{d.live.in_kitchen}</b> in the kitchen<span className="t-small">{d.live.delayed ? `${d.live.delayed} late` : "all on time"}</span></li>
              <li className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: d.live.deliveries_pending ? "#C58A1A" : "#1B7A4B" }} /><b className="num">{d.live.deliveries_pending}</b> deliveries waiting<span className="t-small">{d.live.deliveries_pending ? "needs a rider" : "all clear"}</span></li>
              <li className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#9AA39E]" /><b className="num">{Math.max(0, d.live.tables - d.live.occupied)}</b> tables free</li>
            </ul></div>
        </div>
      </section>

      {go.length > 0 && <div className="flex flex-wrap gap-2 mb-5" aria-label="Quick actions">
        {go.map((g) => <Link key={g.href} href={g.href} className={`btn press ${g.primary ? "btn-primary" : ""}`}><g.icon size={16} />{g.label}</Link>)}
      </div>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {d.money && <section className="card p-5 sm:p-6 min-w-0" aria-label="Sales by hour">
          <div className="flex items-start gap-3 flex-wrap"><div className="flex-1"><h2 className="t-h2">When do sales happen</h2><p className="text-[13px] text-ink2 mt-0.5">{peak ? <>Busiest hour: <b>{hr12(peak.hr)}</b> with {inr(peak.today)}</> : "No sales yet. Bars fill in as bills are paid."}</p></div>
            <div className="flex gap-4 text-[12.5px] text-ink2"><span><i className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5" style={{ background: "var(--primary)" }} />This day</span><span><i className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5" style={{ background: "#D9CFA8" }} />Same day last week</span></div></div>
          <div className="relative mt-5 pt-3 pl-12 overflow-hidden">
            {[1, 0.5, 0].map((f) => <div key={f} className="absolute left-0 right-0 flex items-center gap-2" style={{ bottom: `calc(26px + ${f} * (100% - 26px - 8px))` }}><span className="w-10 text-right text-[11px] text-ink3 num">{f ? inr(Math.round(max * f)) : "0"}</span><span className="flex-1 border-t border-dashed border-line" /></div>)}
            <div className="flex items-end gap-1.5 h-56" role="img" aria-label="Sales for each hour of the day">
              {d.hourly.map((h: any) => <div key={h.hr} className="flex-1 flex flex-col items-center justify-end h-full relative z-[1]" title={`${hr12(h.hr)}: this day ${inr(h.today)}, last week ${inr(h.last_week)}`}>
                <div className="w-full flex items-end gap-[2px] flex-1">
                  <div className="flex-1 rounded-t" style={{ height: `${(h.today / max) * 100}%`, background: peak && h.hr === peak.hr ? "var(--primary)" : "#5E9C82", minHeight: h.today ? 4 : 0 }} />
                  <div className="flex-1 rounded-t" style={{ height: `${(h.last_week / max) * 100}%`, background: "#D9CFA8", minHeight: h.last_week ? 4 : 0 }} /></div>
                <span className="text-[10.5px] text-ink3 num mt-1.5 h-4">{h.hr % 2 === 0 ? hr12(h.hr) : ""}</span></div>)}
            </div></div>
        </section>}
        <section className="card p-5 sm:p-6 min-w-0" aria-label="Best sellers"><h2 className="t-h2">Best sellers</h2><p className="text-[13px] text-ink2 mt-0.5 mb-4">What people ordered most</p>
          {!d.top.length ? <Empty text="No sales yet for this day." /> : <ol className="grid gap-3.5">{d.top.map((t: any, i: number) => <li key={t.name}>
            <div className="flex items-center gap-3 text-[14px]"><span className="w-6 h-6 rounded-full grid place-items-center text-[12px] font-bold num" style={i < 3 ? { background: "var(--primary)", color: "#fff" } : { background: "#EEF1EF", color: "var(--ink-2)" }}>{i + 1}</span><span className="flex-1 font-semibold">{t.name}</span><span className="num text-ink2">{t.qty} sold</span>{d.money && <span className="num font-semibold w-20 text-right">{inr(t.value)}</span>}</div>
            <div className="ml-9 mt-1.5 h-2 rounded-full bg-[#EEF1EF]"><div className="h-full rounded-full" style={{ width: `${(Number(t.qty) / topMax) * 100}%`, background: i < 3 ? "var(--primary)" : "#9DBFAF" }} /></div></li>)}</ol>}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] mt-4">
        {d.comparison.length > 0 && <section className="card p-5 sm:p-6 min-w-0"><h2 className="t-h2 mb-4">Branch by branch</h2>
          <ul className="grid gap-3.5">{d.comparison.map((c: any) => <li key={c.name}><div className="flex text-[14px]"><span className="flex-1 font-semibold">{c.name}</span><span className="num font-semibold">{inr(c.net_sales)}</span><span className="t-small ml-3 w-16 text-right">{c.bills} {Number(c.bills) === 1 ? "bill" : "bills"}</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-[#EEF1EF]"><div className="h-full rounded-full" style={{ width: `${(Number(c.net_sales) / cmpMax) * 100}%`, background: "var(--primary)" }} /></div></li>)}</ul></section>}
        <section className="card p-5 sm:p-6 min-w-0"><div className="flex items-center mb-4"><h2 className="t-h2 flex-1">Running low</h2>{can("inventory") && <Link href="/inventory" className="text-[13px] font-semibold flex items-center gap-1" style={{ color: "var(--primary)" }}>See all stock <ArrowRight size={14} /></Link>}</div>
          {!d.low.length ? <Empty text="Everything is above its reorder level." /> : <ul className="grid gap-3.5">{d.low.map((l: any, i: number) => { const f = l.reorder ? Math.max(0.03, Math.min(1, Number(l.qty) / Number(l.reorder))) : 0.03; return <li key={l.name + i}>
            <div className="flex text-[14px]"><span className="flex-1 font-semibold">{l.name}{l.branch && d.comparison.length > 0 ? <span className="t-small font-normal"> · {l.branch}</span> : null}</span><span className="num" style={{ color: f < 0.4 ? "#B3261E" : "#986F2A" }}>{Number(l.qty).toFixed(1)} {l.unit ?? ""} left</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-[#EEF1EF]"><div className="h-full rounded-full" style={{ width: `${f * 100}%`, background: f < 0.4 ? "#D9534F" : "#E0A93B" }} /></div><div className="t-small mt-0.5">Order again below {Number(l.reorder).toFixed(0)} {l.unit ?? ""}</div></li>; })}</ul>}
        </section>
      </div>
      {d.pick && <p className="text-[13px] text-ink2 mt-6">Today&apos;s special is <b>{d.pick.name_en}</b> at {inr(d.pick.price)}. <Link href="/menu" className="underline">Change it in Menu</Link></p>}
    </>
  );
}
