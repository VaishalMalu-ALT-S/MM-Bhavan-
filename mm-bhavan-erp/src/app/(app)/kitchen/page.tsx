"use client";
import { useEffect, useRef, useState } from "react";
import { Flame, Play, Check, Undo2, BellRing, Volume2, VolumeX } from "lucide-react";
import { rpc, useEvents, useLoad } from "@/lib/api";
import { Loading, useApp, useAct } from "@/components/kit";

const STATIONS = [{ id: "dosa", l: "Dosa" }, { id: "meals", l: "Meals" }, { id: "beverages", l: "Beverages" }, { id: "sweets", l: "Sweets" }, { id: "pass", l: "Pass" }, { id: "history", l: "Recall" }];
const COLOUR: Record<string, string> = { green: "#3DBE7C", amber: "#E5A12B", red: "#E5584F" };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function Kitchen() {
  const { branchId, can } = useApp();
  const [station, setStation] = useState("dosa"); const [sound, setSound] = useState(true); const [now, setNow] = useState(Date.now());
  const tick = station !== "pass" && station !== "history";
  const { data: tickets, loading, error, reload } = useLoad<any[]>(branchId && tick ? "kds.tickets" : null, { branchId, station }, [branchId, station]);
  const allday = useLoad<any[]>(branchId && tick ? "kds.allDay" : null, { branchId, station }, [branchId, station]);
  const pass = useLoad<any[]>(branchId && station === "pass" ? "kds.pass" : null, { branchId }, [branchId, station]);
  const hist = useLoad<any[]>(branchId && station === "history" ? "kds.history" : null, { branchId, station: "dosa" }, [branchId, station]);
  const [loaded, setLoaded] = useState(Date.now()); const seen = useRef<Set<string>>(new Set());
  const { run } = useAct();
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { setLoaded(Date.now()); }, [tickets]);
  const refresh = () => { reload(); allday.reload(); pass.reload(); hist.reload(); };
  useEvents(["kot", "order"], refresh);
  useEffect(() => { // chime for each ticket that is new to this screen
    if (!tickets) return; let fresh = false;
    for (const t of tickets) if (!seen.current.has(t.id)) { if (seen.current.size > 0 || tickets.length) fresh = fresh || seen.current.size > 0; seen.current.add(t.id); }
    if (fresh && sound) try { const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.15, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.5); o.start(); o.stop(c.currentTime + 0.5); } catch { /* sound is optional */ }
  }, [tickets, sound]);
  const act = (kotId: string, action: string) => run(async () => { await rpc("kds.act", { kotId, action }); refresh(); });
  const canAct = can("kds", "E");
  return (
    <div className="rounded-3xl p-4 min-h-[calc(100vh-88px)]" style={{ background: "#fff", color: "#15211C", border: "1px solid var(--line)" }}>
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {STATIONS.map((s) => <button key={s.id} className="touch rounded-full px-5 font-bold press" style={{ background: station === s.id ? "var(--primary)" : "#EEF2F0", color: station === s.id ? "#fff" : "#3E4C45" }} onClick={() => setStation(s.id)}>{s.l}</button>)}
        <span className="flex-1" />
        {tick && allday.data && <div className="flex gap-2 flex-wrap">{allday.data.slice(0, 6).map((a) => <span key={a.name} className="rounded-full px-3 py-1.5 text-[13px] font-bold" style={{ background: "#EEF2F0" }}>{a.qty} {a.name}</span>)}</div>}
        <button className="touch rounded-full px-3 press" style={{ background: "#F4F6F5" }} onClick={() => setSound(!sound)} aria-label={sound ? "Mute" : "Unmute"}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
      </div>
      {tick && (loading && !tickets ? <Loading /> : error && !tickets ? <Loading error={error} retry={reload} /> : !tickets?.length ? <div className="text-center py-24 opacity-70"><div className="t-h2">No tickets waiting at this station</div><p className="mt-1">New orders appear here the moment they are sent.</p></div> :
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(250px,1fr))" }}>
          {tickets.map((t) => {
            const age = t.ageSecs + Math.floor((now - loaded) / 1000); const colour = age > t.targetSecs ? "red" : age > t.targetSecs * 0.7 ? "amber" : "green";
            return <article key={t.id} className="chit p-4 pb-6" style={{ borderTop: `6px solid ${COLOUR[colour]}` }} aria-label={`Ticket ${t.no}`}>
              <div className="flex items-center gap-2 mb-2"><span className="text-[22px] font-extrabold">#{t.no}</span><span className="rounded-full px-2.5 py-0.5 text-[12px] font-bold" style={{ background: "#EEF2F0" }}>{t.table ? `Table ${t.table}` : t.token ? `Token ${t.token}` : t.channel}</span>{t.rush && <span className="flex items-center gap-1 text-[12px] font-extrabold" style={{ color: "#C2410C" }}><Flame size={14} />RUSH</span>}{t.recalled && <span className="text-[11px] font-bold opacity-70">RECALLED</span>}<span className="ml-auto text-[20px] font-extrabold num" style={{ color: COLOUR[colour] }}>{mmss(age)}</span></div>
              <ul className="grid gap-1.5 mb-3">{t.items.map((i: any) => <li key={i.id} className={`flex gap-2 ${i.cancelled ? "line-through opacity-50" : ""}`}><span className="font-extrabold text-[17px] w-8 num">{Number(i.qty)}</span><div className="flex-1"><div className="font-bold text-[15px] leading-tight">{i.name}</div>{i.variant && <div className="text-[12px] opacity-75">{i.variant}</div>}{i.notes && <div className="text-[12px] font-bold" style={{ color: "#986F2A" }}>Note: {i.notes}</div>}</div><span className="text-[11px] font-bold opacity-70 self-center">{i.status}</span></li>)}</ul>
              {t.notes && <div className="text-[12px] mb-2 opacity-80">{t.notes}</div>}
              {canAct && <div className="flex gap-2">
                {t.status === "new" && <button className="touch flex-1 rounded-xl font-bold flex items-center justify-center gap-1 press" style={{ background: "#2E6FD0", color: "#fff" }} onClick={() => act(t.id, "start")}><Play size={15} />Start</button>}
                <button className="touch flex-1 rounded-xl font-bold flex items-center justify-center gap-1 press" style={{ background: "#2FA566", color: "#fff" }} onClick={() => act(t.id, "ready")}><Check size={16} />Ready</button>
                {!t.rush && <button className="touch rounded-xl px-3 press" style={{ background: "#FDECE3", color: "#C2410C" }} aria-label="Mark rush" onClick={() => act(t.id, "rush")}><Flame size={16} /></button>}
              </div>}
            </article>;
          })}
        </div>)}
      {station === "pass" && (pass.loading ? <Loading /> : !pass.data?.length ? <div className="text-center py-24 opacity-70"><div className="t-h2">Nothing waiting at the pass</div></div> :
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(210px,1fr))" }}>{pass.data.map((p) => <div key={p.id} className="rounded-2xl p-4" style={{ background: "#F4F6F5" }}><div className="flex items-center gap-2"><BellRing size={18} style={{ color: "#1B7A4B" }} /><span className="t-h3">{p.table_name ? `Table ${p.table_name}` : `Token ${p.token_no}`}</span></div><div className="opacity-75 text-[13px] mt-1">{p.station} ticket #{p.no} is ready</div>{canAct && <button className="touch w-full mt-3 rounded-xl font-bold press" style={{ background: "#fff", color: "#101714" }} onClick={() => run(async () => { await rpc("kds.act", { kotId: p.id, action: "serve" }); pass.reload(); })}>Mark served</button>}</div>)}</div>)}
      {station === "history" && (hist.loading ? <Loading /> : !hist.data?.length ? <div className="text-center py-24 opacity-70"><div className="t-h2">No tickets to recall yet</div></div> :
        <div className="grid gap-3 max-w-3xl">{hist.data.map((h) => <div key={h.id} className="rounded-2xl p-4 flex items-center gap-3" style={{ background: "#F4F6F5" }}><span className="font-extrabold text-[18px]">#{h.no}</span><span className="flex-1 text-[13px]">{h.items}</span>{canAct && <button className="touch rounded-xl px-4 font-bold flex items-center gap-1 press" style={{ background: "#EEF2F0" }} onClick={() => act(h.id, "recall")}><Undo2 size={15} />Recall</button>}</div>)}</div>)}
    </div>
  );
}
