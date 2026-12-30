"use client";
import { useState } from "react";
import { BellRing, Clock, Plus, Minus, UserCheck, UserX } from "lucide-react";
import { rpc, useLoad } from "@/lib/api";
import { Empty, useAct } from "@/components/kit";

const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function JoinForm({ branchId, guests: g0, onDone }: { branchId: string; guests?: number; onDone: () => void }) {
  const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [guests, setGuests] = useState(g0 ?? 2); const [note, setNote] = useState(""); const { run } = useAct();
  async function go(e: React.FormEvent) {
    e.preventDefault();
    const r = await run(() => rpc<any>("wait.join", { branchId, name, phone: phone || undefined, guests, note: note || undefined }));
    if (r) { setName(""); setPhone(""); setNote(""); setGuests(2); onDone(); }
  }
  return <form onSubmit={go} className="card p-4 grid gap-3 content-start" aria-label="Add to waiting list">
    <div className="font-bold text-[14px]">Add a guest</div>
    <div><label className="lbl">Name</label><input className="field" value={name} onChange={(e) => setName(e.target.value)} /></div>
    <div><label className="lbl">Mobile number</label><input className="field" inputMode="tel" placeholder="Optional" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} /></div>
    <div><label className="lbl">How many guests</label><div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Guests">
      <button type="button" className="btn !p-2.5" aria-label="One less" onClick={() => setGuests(Math.max(1, guests - 1))}><Minus size={16} /></button>
      <div className="w-10 text-center text-[24px] font-bold num">{guests}</div>
      <button type="button" className="btn !p-2.5" aria-label="One more" onClick={() => setGuests(Math.min(60, guests + 1))}><Plus size={16} /></button>
      <div className="flex gap-1.5">{[2, 4, 6, 8].map((n) => <button key={n} type="button" className={`chip !px-3 ${guests === n ? "on" : ""}`} onClick={() => setGuests(n)}>{n}</button>)}</div></div></div>
    <div><label className="lbl">Note</label><input className="field" placeholder="High chair, wheelchair, prefers AC" value={note} onChange={(e) => setNote(e.target.value)} /></div>
    <button className="btn btn-primary justify-center">Add to waiting list</button>
  </form>;
}

export function WaitingList({ branchId, data, reload, guests, canEdit }: { branchId: string; data: any; reload: () => void; guests?: number; canEdit: boolean }) {
  const { run } = useAct();
  const act = async (fn: () => Promise<any>, ok: string) => { if (await run(fn, ok)) reload(); };
  const st = data?.stats;
  return <div className="grid lg:grid-cols-[320px_minmax(0,1fr)] gap-4 items-start">
    {canEdit ? <JoinForm key={guests ?? 0} branchId={branchId} guests={guests} onDone={reload} /> : <div className="card p-4 t-small">You can view the queue but not change it.</div>}
    <div>
      <div className="flex gap-2 flex-wrap mb-3">
        <span className="badge" style={{ background: "var(--primary-soft)", color: "var(--primary)" }}>Waiting {st?.waiting ?? 0}</span>
        <span className="badge" style={{ background: "#E5EEF8", color: "#1F5FA8" }}>Seated today {st?.seatedToday ?? 0}</span>
        <span className="badge" style={{ background: "#FBE6E4", color: "#B3261E" }}>Left today {st?.leftToday ?? 0}</span>
        {st?.avgWaitMin != null && <span className="badge" style={{ background: "#F5ECD9", color: "#986F2A" }}>Average wait {st.avgWaitMin} min</span>}
      </div>
      {!data?.entries.length && <Empty text="Nobody is waiting. When no table fits a party, add them here." />}
      <ol className="grid gap-2" aria-label="Queue">
        {data?.entries.map((w: any) => <li key={w.id} className="border border-line rounded-xl p-3 flex items-center gap-3 flex-wrap" style={w.status === "notified" ? { borderColor: "var(--primary)", background: "var(--primary-soft)" } : undefined}>
          <div className="w-11 h-11 rounded-lg grid place-items-center font-bold text-[15px] num bg-white border border-line" aria-label={`Token ${w.no}`}>#{w.no}</div>
          <div className="flex-1 min-w-[180px]">
            <div className="font-semibold text-[14.5px]">{w.name} <span className="font-normal text-ink3">· {w.guests} {w.guests === 1 ? "guest" : "guests"}{w.phone ? ` · ${w.phone}` : ""}</span></div>
            <div className="t-small flex items-center gap-1 flex-wrap"><Clock size={12} />Waiting {w.waited_min} min{w.quote_min != null ? `, told ${w.quote_min} min` : ""}
              {w.note ? ` · ${w.note}` : ""}</div>
            <div className="text-[13px] font-semibold mt-0.5" style={{ color: w.status === "notified" || w.ready ? "var(--primary)" : "var(--ink-2)" }}>
              {w.status === "notified" ? `Called. ${w.table_text} is held until ${hm(w.hold_until)}` : w.ready ? `Table ready: ${w.table_text}` : w.wait_min != null ? `About ${w.wait_min} min more${w.table_text ? ` (${w.table_text})` : ""}` : "No table can take this party soon"}
            </div>
          </div>
          {canEdit && <div className="flex gap-2 flex-wrap">
            {w.status === "waiting" && <button className="btn" disabled={!w.ready} title={w.ready ? "Tell the guest and hold the table" : "No table is free yet"} onClick={() => act(() => rpc("wait.notify", { id: w.id }), `${w.name} called. Table held`)}><BellRing size={14} />Call</button>}
            <button className="btn btn-primary" disabled={!w.ready} onClick={() => act(() => rpc("wait.seat", { branchId, id: w.id }), `${w.name} seated`)}><UserCheck size={14} />Seat now</button>
            <button className="btn" onClick={() => act(() => rpc("wait.leave", { id: w.id }), "Removed from the list")} aria-label={`Remove ${w.name}`}><UserX size={14} /></button>
          </div>}
        </li>)}
      </ol>
      <Messages branchId={branchId} canEdit={canEdit} refresh={data} />
      <p className="t-small mt-3">The first guest in line gets the first free table. Waits are worked out from the stays now at the tables and the bookings ahead. A called guest's table is held for {data?.holdMin ?? 15} minutes.</p>
    </div>
  </div>;
}

function Messages({ branchId, canEdit, refresh }: { branchId: string; canEdit: boolean; refresh: unknown }) {
  const m = useLoad<any[]>("notify.list", { branchId }, [branchId, refresh]); const { run } = useAct();
  if (!m.data?.length) return null;
  return <div className="mt-5"><div className="font-bold text-[13.5px] mb-2">Messages to guests</div>
    <ul className="grid gap-1.5">{m.data.slice(0, 8).map((n) => <li key={n.id} className="flex items-center gap-2 text-[12.5px] border border-line rounded-lg px-3 py-2">
      <span className="badge" style={n.status === "sent" ? { background: "var(--primary-soft)", color: "var(--primary)" } : { background: "#FBE6E4", color: "#B3261E" }}>{n.status === "sent" ? "Sent" : n.status === "failed" ? "Not sent" : "Waiting"}</span>
      <span className="flex-1 min-w-0 truncate" title={n.body}>{n.channel === "whatsapp" ? "WhatsApp" : "SMS"} to {n.to_phone}: {n.body}</span>
      {n.status !== "sent" && n.error && <span className="t-small truncate max-w-[220px]" title={n.error}>{n.error}</span>}
      {canEdit && n.status === "failed" && <button className="btn !py-1" onClick={async () => { if (await run(() => rpc("notify.resend", { id: n.id }))) m.reload(); }}>Try again</button>}
    </li>)}</ul></div>;
}
