"use client";
import { useEffect, useRef, useState } from "react";
import { Flame, Play, Check, Undo2, BellRing, Volume2, VolumeX } from "lucide-react";
import { rpc, useEvents, useLoad } from "@/lib/api";
import { Loading, useApp, useAct } from "@/components/kit";

const COLOUR: Record<string, string> = { green: "#3DBE7C", amber: "#E5A12B", red: "#E5584F" };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function Kitchen() {
  const { branchId, can } = useApp();
  const [station, setStation] = useState(""); const sections = useLoad<{ id: string; label: string }[]>(branchId ? "kds.stations" : null, { branchId }, [branchId]);
  const STATIONS = [...(sections.data ?? []).map((x: any) => ({ id: x.id, l: x.waiting ? `${x.label} (${x.waiting})` : x.label })), { id: "pass", l: "Ready to serve" }, ...(can("kds", "E") || can("cook", "E") ? [{ id: "history", l: "Bring back" }] : [])];
  useEffect(() => { if (!station && sections.data) setStation(sections.data[0]?.id ?? "pass"); }, [sections.data, station]); const [sound, setSound] = useState(true); const [now, setNow] = useState(Date.now());
  const tick = !!station && station !== "pass" && station !== "history";
  const { data: tickets, loading, error, reload } = useLoad<any[]>(branchId && tick ? "kds.tickets" : null, { branchId, station }, [branchId, station]);
  const allday = useLoad<any[]>(branchId && tick ? "kds.allDay" : null, { branchId, station }, [branchId, station]);
  const pass = useLoad<any[]>(branchId && station === "pass" ? "kds.pass" : null, { branchId }, [branchId, station]);
  const hist = useLoad<any[]>(branchId && station === "history" ? "kds.history" : null, { branchId }, [branchId, station]);
  const [loaded, setLoaded] = useState(Date.now()); const seen = useRef<Set<string>>(new Set());
  const { run } = useAct();
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { setLoaded(Date.now()); }, [tickets]);
  const refresh = () => { sections.reload(); reload(); allday.reload(); pass.reload(); hist.reload(); };
  useEvents(["kot", "order"], refresh);
  useEffect(() => { // chime for each ticket that is new to this screen
    if (!tickets) return; let fresh = false;
    for (const t of tickets) if (!seen.current.has(t.id)) { if (seen.current.size > 0 || tickets.length) fresh = fresh || seen.current.size > 0; seen.current.add(t.id); }
    if (fresh && sound) try { const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.15, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.5); o.start(); o.stop(c.currentTime + 0.5); } catch { /* sound is optional */ }
  }, [tickets, sound]);
  const act = (kotId: string, action: string) => run(async () => { await rpc("kds.act", { kotId, action }); refresh(); }, action === "call" ? "Call sent" : undefined);
  const cook = can("cook", "E"); const supervise = can("kds", "E") || cook; const canServe = cook || can("floor", "E") || can("pos", "E") || can("kds", "E");
  return (
    <div className="sm:rounded-3xl p-0 sm:p-4 min-h-[calc(100vh-88px)] sm:border" style={{ background: "#fff", color: "#15211C", borderColor: "var(--line)" }}>
      <div className="flex items-center gap-2 mb-3">
        <div className="flex gap-2 overflow-x-auto flex-1 min-w-0 pb-1" style={{ scrollbarWidth: "none" }} role="tablist">
          {STATIONS.map((s) => <button key={s.id} role="tab" aria-selected={station === s.id} className="touch rounded-full px-5 font-bold press shrink-0" style={{ background: station === s.id ? "var(--primary)" : "#EEF2F0", color: station === s.id ? "#fff" : "#3E4C45" }} onClick={() => setStation(s.id)}>{s.l}</button>)}
        </div>
        <button className="touch rounded-full px-3 press shrink-0" style={{ background: "#F4F6F5" }} onClick={() => setSound(!sound)} aria-label={sound ? "Mute" : "Unmute"}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
      </div>
      {tick && !!allday.data?.length && <div className="flex gap-2 overflow-x-auto mb-3 pb-1" style={{ scrollbarWidth: "none" }}><span className="text-[12px] font-semibold opacity-60 self-center shrink-0">Still to cook:</span>{allday.data.slice(0, 8).map((a) => <span key={a.name} className="rounded-full px-3 py-1.5 text-[13px] font-bold shrink-0" style={{ background: "#EEF2F0" }}>{a.qty} {a.name}</span>)}</div>}
      {tick && (loading && !tickets ? <Loading /> : error && !tickets ? <Loading error={error} retry={reload} /> : !tickets?.length ? <div className="text-center py-24 opacity-70"><div className="t-h2">No orders waiting here</div><p className="mt-1">New orders appear here the moment they are sent.</p></div> :
        <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,270px),1fr))" }}>
          {tickets.map((t) => {
            const age = t.ageSecs + Math.floor((now - loaded) / 1000); const colour = age > t.targetSecs ? "red" : age > t.targetSecs * 0.7 ? "amber" : "green";
            const live = t.items.filter((i: any) => !i.cancelled); const allReady = live.length > 0 && live.every((i: any) => i.status === "ready" || i.status === "served");
            const lab = t.table ? `Table ${t.table}` : t.token ? `Token ${t.token}` : t.channel;
            if (t.orderCancelled) return <article key={t.id} className="chit p-4" style={{ background: "#FDECEA" }} aria-label={`Cancelled ticket ${t.no}`}>
              <div className="flex items-center gap-2 mb-1"><span className="text-[22px] font-extrabold">#{t.no}</span><span className="rounded-full px-2.5 py-0.5 text-[12px] font-bold" style={{ background: "#fff" }}>{lab}</span></div>
              <div className="font-extrabold text-[15px]" style={{ color: "#B3261E" }}>THIS ORDER IS CANCELLED. STOP COOKING.</div>
              <ul className="mt-2 mb-3 text-[14px]">{live.map((i: any) => <li key={i.id} className="line-through opacity-70">{Number(i.qty)} x {i.name}</li>)}</ul>
              {cook && <button className="touch w-full rounded-xl font-bold press" style={{ background: "#B3261E", color: "#fff" }} onClick={() => act(t.id, "dismiss")}>OK, remove it</button>}
            </article>;
            const CH: Record<string, string> = { dine_in: "Dine in", takeaway: "Takeaway", own_delivery: "Delivery", swiggy: "Swiggy", zomato: "Zomato" };
            const pill = colour === "red" ? { bg: "#FDECEA", fg: "#B3261E" } : colour === "amber" ? { bg: "#FFF1D6", fg: "#986F2A" } : { bg: "#E3F3EA", fg: "#1B7A4B" };
            const doneCount = live.filter((i: any) => i.status === "ready" || i.status === "served").length;
            return <article key={t.id} className="chit p-4 pb-4 flex flex-col" aria-label={`Order ${t.no}`}>
              <div className="flex items-center gap-2 mb-2">
                <span className="rounded-md px-2 py-0.5 text-[12px] font-bold" style={{ background: t.table ? "#E5EEF8" : "#EFE7F8", color: t.table ? "#1F5FA8" : "#6B3FA0" }}>{CH[t.channel] ?? t.channel}</span>
                {t.followUp && <span className="rounded-md px-2 py-0.5 text-[12px] font-bold" style={{ background: "#E5EEF8", color: "#1F5FA8" }}>More items added</span>}
                {t.rush && <span className="flex items-center gap-1 text-[12px] font-bold" style={{ color: "#C2410C" }}><Flame size={13} />Urgent</span>}
                {t.recalled && <span className="text-[12px] font-semibold opacity-70">Brought back</span>}
                <span className="ml-auto rounded-md px-2.5 py-0.5 text-[12px] font-bold" style={{ background: t.status === "started" ? "#FFF1D6" : "#EEF2F0", color: t.status === "started" ? "#986F2A" : "#4A5750" }}>{t.status === "started" ? "Cooking" : "Not started"}</span>
              </div>
              <div className="text-[22px] font-extrabold leading-tight mb-3">Order #{t.no}</div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 mb-3 text-[13px]">
                <div><dt className="opacity-60">For</dt><dd className="font-bold">{lab}</dd></div>
                <div><dt className="opacity-60">Waiting for</dt><dd><span className="inline-block rounded-md px-2 py-0.5 font-extrabold num" style={{ background: pill.bg, color: pill.fg }}>{mmss(age)}</span></dd></div>
                <div><dt className="opacity-60">Cook</dt><dd className="font-bold">{t.takenName ? (t.mine ? "You" : t.takenName) : "Nobody yet"}</dd></div>
                <div><dt className="opacity-60">Dishes ready</dt><dd className="font-bold">{doneCount} of {live.length}</dd></div>
              </dl>
              <ul className="grid gap-2 mb-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>{t.items.map((i: any) => <li key={i.id} className={`flex gap-2 items-start ${i.cancelled ? "line-through opacity-50" : ""}`}><span className="font-extrabold text-[16px] w-6 num">{Number(i.qty)}</span><div className="flex-1 min-w-0"><div className="font-bold text-[15px] leading-tight">{i.name}{i.cancelled && <span className="ml-1 text-[11px] font-extrabold" style={{ color: "#B3261E" }}> (cancelled)</span>}</div>{i.variant && <div className="text-[12px] opacity-75">{i.variant}</div>}{i.notes && <div className="text-[12px] font-bold" style={{ color: "#986F2A" }}>Note: {i.notes}</div>}</div>
                {i.cancelled ? null : i.status === "ready" || i.status === "served" ? <span className="text-[12px] font-bold px-2 py-0.5 rounded-md" style={{ background: "#E3F3EA", color: "#1B7A4B" }}>Done</span> : cook && live.length > 1 ? <button className="rounded-md px-2.5 py-1 text-[12px] font-bold press" style={{ border: "1px solid #1B7A4B", color: "#1B7A4B" }} aria-label={`${i.name} is done`} onClick={() => run(async () => { await rpc("kds.act", { itemId: i.id, action: "ready" }); refresh(); })}>Mark done</button> : <span className="text-[12px] font-semibold opacity-60">{i.status === "started" ? "Cooking" : "Waiting"}</span>}</li>)}</ul>
              {t.notes && <div className="text-[12px] mb-3 opacity-80">Order note: {t.notes}</div>}
              <div className="grid gap-2 mt-auto">{cook && <>
                {t.status === "new" ? <button className="touch w-full rounded-xl font-bold flex items-center justify-center gap-1 press" style={{ background: "var(--primary)", color: "#fff" }} onClick={() => act(t.id, "start")}><Play size={15} />Start cooking</button>
                  : <button className="touch w-full rounded-xl font-bold flex items-center justify-center gap-1 press" style={{ background: "var(--primary)", color: "#fff" }} onClick={() => act(t.id, "ready")}><Check size={16} />Everything is ready</button>}
                <div className="grid grid-cols-2 gap-2">
                  {!t.takenBy && <button className="touch rounded-xl font-bold press" style={{ background: "#fff", border: "1px solid var(--line)" }} onClick={() => act(t.id, "take")}>I will cook this</button>}
                  {t.takenBy && !t.mine && <button className="touch rounded-xl font-bold press" style={{ background: "#fff", border: "1px solid var(--line)" }} onClick={() => run(async () => { await rpc("kds.act", { kotId: t.id, action: "take", force: true }); refresh(); }, "You are now cooking this")}>Take over</button>}
                  {t.mine && <button className="touch rounded-xl font-bold press" style={{ background: "#fff", border: "1px solid var(--line)" }} onClick={() => act(t.id, "release")}>Leave it</button>}
                  {t.status === "new" ? <button className="touch rounded-xl font-bold press" style={{ background: "#fff", border: "1px solid var(--line)" }} onClick={() => act(t.id, "ready")}>Already done</button> : <span />}
                </div>
                </>}
                {!cook && <div className="t-small text-center py-1">{t.takenName ? `${t.takenName} is cooking this.` : "Waiting for the kitchen staff to start."}</div>}
                {!cook && supervise && t.takenBy && <button className="touch w-full rounded-xl font-bold press" style={{ background: "#fff", border: "1px solid var(--line)" }} onClick={() => act(t.id, "release")}>Free this order for another cook</button>}
                {supervise && !t.rush && <button className="touch w-full rounded-xl font-bold flex items-center justify-center gap-1 press" style={{ background: "#FDECE3", color: "#C2410C" }} onClick={() => act(t.id, "rush")}><Flame size={15} />Make urgent</button>}
              </div>
            </article>;
          })}
        </div>)}
      {station === "pass" && (pass.loading && !pass.data ? <Loading /> : !pass.data?.length ? <div className="text-center py-24 opacity-70"><div className="t-h2">Nothing is waiting to be served</div><p className="mt-1">Finished orders show here until they reach the guest.</p></div> :
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,250px),1fr))" }}>{pass.data.map((p) => { const mins = Math.max(0, Math.floor((now - new Date(p.ready_at).getTime()) / 60000)); return <div key={p.id} className="rounded-2xl p-4" style={{ background: mins >= 5 ? "#FFF6E0" : "#F4F6F5", border: "1px solid var(--line)" }}>
          <div className="flex items-center gap-2"><BellRing size={18} style={{ color: "#1B7A4B" }} /><span className="t-h3">{p.table_name ? `Table ${p.table_name}` : `Token ${p.token_no}`}</span><span className="ml-auto text-[13px] font-bold num" style={{ color: mins >= 5 ? "#986F2A" : "#1B7A4B" }}>{mins} min</span></div>
          <div className="opacity-75 text-[13px] mt-1">{p.station} order #{p.no} is ready{p.guest ? ` for ${p.guest}` : ""}</div>
          {p.call_count > 0 && <div className="t-small mt-1">Called {p.call_count} {p.call_count === 1 ? "time" : "times"}</div>}
          {canServe && <div className="grid grid-cols-2 gap-2 mt-3"><button className="touch rounded-xl font-bold press" style={{ background: "#fff", border: "1px solid var(--line)" }} onClick={() => act(p.id, "call")}>{p.table_name ? "Call waiter" : "Call guest"}</button><button className="touch rounded-xl font-bold press" style={{ background: "var(--primary)", color: "#fff" }} onClick={() => act(p.id, "serve")}>{p.table_name ? "Served to table" : "Given to guest"}</button></div>}</div>; })}</div>)}
      {station === "history" && (hist.loading && !hist.data ? <Loading /> : !hist.data?.length ? <div className="text-center py-24 opacity-70"><div className="t-h2">Nothing to bring back yet</div><p className="mt-1">Orders finished today that are not paid yet show here, in case one was marked done by mistake.</p></div> :
        <div className="grid gap-3 max-w-3xl">{hist.data.map((h) => <div key={h.id} className="rounded-2xl p-4 flex items-center gap-3" style={{ background: "#F4F6F5" }}><span className="font-extrabold text-[18px]">#{h.no}</span><span className="text-[12px] font-bold rounded-full px-2 py-0.5" style={{ background: "#EEF2F0" }}>{h.station}{h.table_name ? `, Table ${h.table_name}` : h.token_no ? `, Token ${h.token_no}` : ""}</span><span className="flex-1 text-[13px]">{h.items}</span>{supervise && <button className="touch rounded-xl px-4 font-bold flex items-center gap-1 press" style={{ background: "#EEF2F0" }} onClick={() => act(h.id, "recall")}><Undo2 size={15} />Bring back</button>}</div>)}</div>)}
    </div>
  );
}
