"use client";
import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCheck, Armchair, Receipt, Utensils, Tag, ChefHat, Bike, Wallet, Plus, ArrowRight, TrendingUp, TrendingDown } from "lucide-react";
import { inr, rpc, useEvents, useLoad, todayIst } from "@/lib/api";
import { Empty, Loading, useApp, useAct } from "@/components/kit";

const hello = () => { const h = ((new Date().getUTCHours() * 60 + new Date().getUTCMinutes() + 330) / 60) % 24; return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

function AreaChart({ points }: { points: { label: string; v: number; g: number; tip?: string }[] }) {
  const W = 620, H = 220, L = 44, B = 26, T = 12, R = 22, n = points.length;
  const max = Math.max(1, ...points.flatMap((p) => [Number(p.v), Number(p.g)])); const top = Math.ceil(max / 50) * 50 || 50;
  const x = (i: number) => L + (n > 1 ? (i * (W - L - R)) / (n - 1) : 0), y = (v: number) => T + (1 - Number(v) / top) * (H - T - B);
  const line = (k: "v" | "g") => points.map((p, i) => { if (i === 0) return `M${x(0)},${y(p[k])}`; const px = x(i - 1), py = y(points[i - 1][k]), cx = (px + x(i)) / 2; return `C${cx},${py} ${cx},${y(p[k])} ${x(i)},${y(p[k])}`; }).join(" ");
  const area = `${line("v")} L${x(n - 1)},${H - B} L${x(0)},${H - B} Z`;
  return <svg viewBox={`0 0 ${W} ${H}`} className="w-full mt-3" role="img" aria-label="Sales chart">
    <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0A4A36" stopOpacity=".28" /><stop offset="1" stopColor="#0A4A36" stopOpacity="0" /></linearGradient></defs>
    {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(top * f)} y2={y(top * f)} stroke="#E6EAE8" strokeDasharray={f ? "3 4" : undefined} /><text x={L - 8} y={y(top * f) + 4} textAnchor="end" fontSize="11" fill="#7A8680">{Math.round(top * f)}</text></g>)}
    <path d={line("g")} fill="none" stroke="#D9CFA8" strokeWidth="2" strokeDasharray="5 4" />
    <path d={area} fill="url(#ag)" /><path d={line("v")} fill="none" stroke="#0A4A36" strokeWidth="2.5" strokeLinecap="round" />
    {points.map((p, i) => <g key={i}>{n <= 8 && <circle cx={x(i)} cy={y(p.v)} r="4" fill="#fff" stroke="#0A4A36" strokeWidth="2" />}<title>{`${p.tip ?? p.label}: ${inr(p.v)} (before: ${inr(p.g)})`}</title>
      {p.label && <text x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#7A8680">{p.label}</text>}{n > 8 && <rect x={x(i) - 8} y={T} width="16" height={H - T - B} fill="transparent" />}</g>)}
  </svg>;
}
function Tile({ i, icon, color, label, value, sub }: { i: number; icon: React.ReactNode; color: string; label: string; value: string; sub: string }) {
  return <div className={`p-5 min-w-0 ${i % 2 ? "border-l border-line" : ""} ${i > 1 ? "border-t border-line" : ""}`}><span className="w-10 h-10 rounded-full grid place-items-center text-white" style={{ background: color, boxShadow: `0 6px 14px -4px ${color}99` }}>{icon}</span>
    <div className="t-small mt-3">{label}</div><div className="text-[24px] font-bold num mt-0.5 truncate">{value}</div><div className="t-small truncate">{sub}</div></div>;
}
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
  const [date, setDate] = useState(todayIst()); const [view, setView] = useState<"week" | "day">("week");
  const { data: d, error, loading, reload } = useLoad<any>(branchId ? "dashboard.get" : null, { branchId: scope === "branch" ? branchId : undefined, date }, [branchId, scope, date]);
  const { run } = useAct();
  useEvents(["order", "kot", "delivery"], () => reload());
  if (loading) return <Loading />;
  if (!d) return <Loading error={error} retry={reload} />;
  const max = Math.max(1, ...d.hourly.map((h: any) => Math.max(h.today, h.last_week)));
  const topMax = Math.max(1, ...d.top.map((t: any) => Number(t.qty)));
  const where = scope === "all" ? "all your branches" : branches.find((b) => b.id === branchId)?.name;
  const weekTotal = (d.week ?? []).reduce((n: number, w: any) => n + Number(w.this_week), 0), weekPrev = (d.week ?? []).reduce((n: number, w: any) => n + Number(w.prev_week), 0);
  const delta = weekPrev > 0 ? Math.round(((weekTotal - weekPrev) / weekPrev) * 100) : null;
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

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] mb-4" aria-label="Sales">
        {d.money ? <div className="card p-5 sm:p-6 min-w-0">
          <div className="flex items-start gap-3 flex-wrap"><div className="flex-1 min-w-[200px]"><h2 className="t-h2">Sales overview</h2>
            <div className="flex items-end gap-3 flex-wrap mt-1"><div className="text-[30px] font-bold num leading-none">{inr(view === "week" ? weekTotal : d.sales.net_sales)}</div>
              {delta != null && <div className="flex items-center gap-1 text-[13px] font-semibold pb-0.5" style={{ color: delta >= 0 ? "#1B7A4B" : "#B3261E" }}>{delta >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}{Math.abs(delta)}% {delta >= 0 ? "more" : "less"} than last week</div>}</div>
            <p className="t-small mt-1">{view === "week" ? "Last 7 days, sales before tax" : peak ? `Busiest hour: ${hr12(peak.hr)} with ${inr(peak.today)}` : "Hour by hour. Fills in as bills are paid."}</p></div>
            <div className="inline-flex rounded-full bg-[#F1F4F2] p-1 text-[13px] font-semibold" role="tablist">{(["week", "day"] as const).map((v) => <button key={v} role="tab" aria-selected={view === v} className={`px-3.5 py-1.5 rounded-full ${view === v ? "bg-white shadow-sm" : "text-ink2"}`} onClick={() => setView(v)}>{v === "week" ? "This week" : "Today by hour"}</button>)}</div></div>
          <AreaChart points={view === "week" ? d.week.map((w: any) => ({ label: new Date(w.day + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short" }), v: w.this_week, g: w.prev_week })) : d.hourly.map((h: any) => ({ label: h.hr % 2 === 0 ? hr12(h.hr) : "", v: h.today, g: h.last_week, tip: hr12(h.hr) }))} />
          <div className="flex gap-4 text-[12.5px] text-ink2 mt-2"><span><i className="inline-block w-2.5 h-2.5 rounded-full mr-1.5" style={{ background: "var(--primary)" }} />{view === "week" ? "These 7 days" : "This day"}</span><span><i className="inline-block w-2.5 h-2.5 rounded-full mr-1.5" style={{ background: "#D9CFA8" }} />{view === "week" ? "The 7 days before" : "Same day last week"}</span></div>
        </div> : <div className="card p-6"><div className="t-h1">Kitchen and floor</div><p className="text-ink2 mt-2">You can see live numbers here. Sales figures are for managers.</p></div>}
        <div className="card min-w-0 grid grid-cols-2" aria-label="Today at a glance">
          {d.money && <Tile i={0} icon={<Wallet size={18} />} color="#14B8A6" label="Billed with tax" value={inr(d.sales.gross)} sub={`GST ${inr(d.sales.gross - d.sales.net_sales)}`} />}
          {d.money && <Tile i={1} icon={<Receipt size={18} />} color="#EC4899" label="Bills" value={String(d.sales.bills)} sub={`About ${inr(d.sales.avgBill)} each`} />}
          <Tile i={2} icon={<Utensils size={18} />} color="#3B82F6" label="Guests seated" value={String(d.sales.covers ?? 0)} sub="Dine in" />
          {d.money && <Tile i={3} icon={<Tag size={18} />} color="#EF4444" label="Discounts given" value={inr(d.sales.discounts)} sub={d.sales.discounts ? "Money given back" : "None today"} />}
        </div>
      </section>

      {go.length > 0 && <div className="flex flex-wrap gap-2 mb-4" aria-label="Quick actions">
        {go.map((g) => <Link key={g.href} href={g.href} className={`btn press ${g.primary ? "btn-primary" : ""}`}><g.icon size={16} />{g.label}</Link>)}
      </div>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {d.money && <section className="card p-5 sm:p-6 min-w-0" aria-label="Recent bills"><div className="flex items-center mb-3"><h2 className="t-h2 flex-1">Recent bills</h2><Link href="/orders" className="text-[13px] font-semibold flex items-center gap-1" style={{ color: "var(--primary)" }}>All orders <ArrowRight size={14} /></Link></div>
          {!d.recent.length ? <Empty text="No bills yet for this day." /> : <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr className="text-left text-ink3 text-[12px]"><th className="py-2 font-semibold">Dish</th><th className="font-semibold">Bill</th><th className="font-semibold text-right pr-5">Amount</th><th className="font-semibold">Time</th><th className="font-semibold text-right">Status</th></tr></thead>
            <tbody>{d.recent.map((r: any) => <tr key={r.id} className="border-t border-line"><td className="py-2.5"><div className="flex items-center gap-3 min-w-0"><span className="w-10 h-10 rounded-full overflow-hidden bg-[#EEF1EF] shrink-0">{r.photo && /* eslint-disable-next-line @next/next/no-img-element */ <img src={r.photo} alt="" className="w-full h-full object-cover" />}</span><span className="font-semibold truncate max-w-[260px]" title={r.items}>{r.items || "Bill"}</span></div></td>
              <td className="num text-ink2">{r.bill_no ?? "-"}</td><td className="num font-semibold text-right pr-5">{inr(r.total)}</td><td className="num text-ink2">{r.billed_at ? new Date(r.billed_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "-"}</td>
              <td className="text-right"><span className="badge" style={r.status === "paid" ? { background: "#E3F3EA", color: "#1B7A4B" } : r.status === "cancelled" ? { background: "#FBE6E4", color: "#B3261E" } : { background: "#FFF1D6", color: "#986F2A" }}>{r.status === "paid" ? "Paid" : r.status === "cancelled" ? "Cancelled" : "Refunded"}</span></td></tr>)}</tbody></table></div>}
        </section>}
        <section className="card p-5 sm:p-6 min-w-0" aria-label="Best sellers"><h2 className="t-h2">Best sellers</h2><p className="text-[13px] text-ink2 mt-0.5 mb-4">What people ordered most</p>
          {!d.top.length ? <Empty text="No sales yet for this day." /> : <ol className="grid gap-3.5">{d.top.slice(0, 6).map((t: any, i: number) => <li key={t.name}>
            <div className="flex items-center gap-3 text-[14px]"><span className="w-6 h-6 rounded-full grid place-items-center text-[12px] font-bold num" style={i < 3 ? { background: "var(--primary)", color: "#fff" } : { background: "#EEF1EF", color: "var(--ink-2)" }}>{i + 1}</span><span className="flex-1 font-semibold truncate">{t.name}</span><span className="num text-ink2">{t.qty} sold</span>{d.money && <span className="num font-semibold w-20 text-right">{inr(t.value)}</span>}</div>
            <div className="ml-9 mt-1.5 h-2 rounded-full bg-[#EEF1EF]"><div className="h-full rounded-full" style={{ width: `${(Number(t.qty) / topMax) * 100}%`, background: i < 3 ? "var(--primary)" : "#9DBFAF" }} /></div></li>)}</ol>}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 mt-4">
        <section className="card p-5 sm:p-6 min-w-0"><h2 className="t-h2 mb-3">Right now</h2>
          <div className="grid grid-cols-[110px_1fr] gap-5 items-center">
            <Ring pct={d.live.tables ? d.live.occupied / d.live.tables : 0} big={`${d.live.occupied}/${d.live.tables}`} small="tables used" />
            <ul className="grid gap-3 text-[14px]">
              <li className="flex items-center gap-2 flex-wrap"><span className="w-2.5 h-2.5 rounded-full" style={{ background: d.live.delayed ? "#B3261E" : "#1B7A4B" }} /><b className="num">{d.live.in_kitchen}</b> in the kitchen<span className="t-small">{d.live.delayed ? `${d.live.delayed} late` : "all on time"}</span></li>
              <li className="flex items-center gap-2 flex-wrap"><span className="w-2.5 h-2.5 rounded-full" style={{ background: d.live.deliveries_pending ? "#C58A1A" : "#1B7A4B" }} /><b className="num">{d.live.deliveries_pending}</b> deliveries waiting</li>
              <li className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#9AA39E]" /><b className="num">{Math.max(0, d.live.tables - d.live.occupied)}</b> tables free</li>
            </ul></div></section>
        {d.comparison.length > 0 && <section className="card p-5 sm:p-6 min-w-0"><h2 className="t-h2 mb-4">Branch by branch</h2>
          <ul className="grid gap-3.5">{d.comparison.map((c: any) => <li key={c.name}><div className="flex text-[14px]"><span className="flex-1 font-semibold">{c.name}</span><span className="num font-semibold">{inr(c.net_sales)}</span><span className="t-small ml-3 w-16 text-right">{c.bills} {Number(c.bills) === 1 ? "bill" : "bills"}</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-[#EEF1EF]"><div className="h-full rounded-full" style={{ width: `${(Number(c.net_sales) / cmpMax) * 100}%`, background: "var(--primary)" }} /></div></li>)}</ul></section>}
        <section className={`card p-5 sm:p-6 min-w-0 ${d.comparison.length ? "" : "lg:col-span-2"}`}><div className="flex items-center mb-4"><h2 className="t-h2 flex-1">Running low</h2>{can("inventory") && <Link href="/inventory" className="text-[13px] font-semibold flex items-center gap-1" style={{ color: "var(--primary)" }}>See all stock <ArrowRight size={14} /></Link>}</div>
          {!d.low.length ? <Empty text="Everything is above its reorder level." /> : <ul className="grid gap-3.5">{d.low.map((l: any, i: number) => { const f = l.reorder ? Math.max(0.03, Math.min(1, Number(l.qty) / Number(l.reorder))) : 0.03; return <li key={l.name + i}>
            <div className="flex text-[14px]"><span className="flex-1 font-semibold">{l.name}{l.branch && d.comparison.length > 0 ? <span className="t-small font-normal"> · {l.branch}</span> : null}</span><span className="num" style={{ color: f < 0.4 ? "#B3261E" : "#986F2A" }}>{Number(l.qty).toFixed(1)} {l.unit ?? ""} left</span></div>
            <div className="mt-1.5 h-2 rounded-full bg-[#EEF1EF]"><div className="h-full rounded-full" style={{ width: `${f * 100}%`, background: f < 0.4 ? "#D9534F" : "#E0A93B" }} /></div></li>; })}</ul>}
        </section>
      </div>
      {d.pick && <p className="text-[13px] text-ink2 mt-6">Today&apos;s special is <b>{d.pick.name_en}</b> at {inr(d.pick.price)}. <Link href="/menu" className="underline">Change it in Menu</Link></p>}
    </>
  );
}
