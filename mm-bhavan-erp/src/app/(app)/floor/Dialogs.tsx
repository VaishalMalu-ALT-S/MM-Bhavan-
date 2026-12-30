"use client";
import { useEffect, useState } from "react";
import { Minus, Plus, Users } from "lucide-react";
import { rpc } from "@/lib/api";
import { Modal, useAct } from "@/components/kit";

type Opt = { tableIds: string[]; names: string[]; capacity: number; spare: number; text: string; freeUntil: string | null };
const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function Stepper({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return <div className="flex items-center gap-3" role="group" aria-label={label}>
    <button type="button" className="btn !p-2.5" aria-label="One less" onClick={() => onChange(Math.max(1, value - 1))}><Minus size={16} /></button>
    <div className="w-14 text-center"><div className="text-[28px] font-bold num leading-none">{value}</div><div className="text-[11.5px] text-ink3 mt-1">{value === 1 ? "guest" : "guests"}</div></div>
    <button type="button" className="btn !p-2.5" aria-label="One more" onClick={() => onChange(Math.min(60, value + 1))}><Plus size={16} /></button>
    <div className="flex gap-1.5 ml-2">{[1, 2, 4, 6, 8].map((n) => <button key={n} type="button" className={`chip !px-3 ${value === n ? "on" : ""}`} onClick={() => onChange(n)}>{n}</button>)}</div>
  </div>;
}

/** Walk-in guests: pick a table, a small one for one person, a join for a big group. */
export function SeatDialog({ branchId, onClose, onDone, openBook, openWait }: { branchId: string; onClose: () => void; onDone: () => void; openBook: (guests: number, at?: string) => void; openWait: (guests: number) => void }) {
  const [guests, setGuests] = useState(2); const [res, setRes] = useState<any>(null); const [err, setErr] = useState(""); const { run } = useAct();
  useEffect(() => { let live = true; setErr(""); rpc<any>("floor.suggest", { branchId, guests }).then((r) => live && setRes(r)).catch((e) => { if (live) { setRes(null); setErr(e.message); } }); return () => { live = false; }; }, [branchId, guests]);
  async function seat(o: Opt) { const r = await run(() => rpc<any>("floor.seat", { branchId, guests, tableIds: o.tableIds }), `Seated ${guests} at ${o.names.join(" + ")}`); if (r) { onDone(); onClose(); } }
  return <Modal title="Seat a party" onClose={onClose}>
    <p className="t-small mb-3">How many people came in? We pick the smallest table that fits, and join tables only when one table is too small.</p>
    <Stepper value={guests} onChange={setGuests} label="Guests" />
    <div className="mt-5 grid gap-2" aria-live="polite">
      {err && <div className="rounded-xl p-3 text-[13px] font-semibold" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>{err}</div>}
      {res?.options.map((o: Opt, i: number) => <div key={o.tableIds.join()} className="flex items-center gap-3 border border-line rounded-xl p-3" style={i === 0 ? { borderColor: "var(--primary)", background: "var(--primary-soft)" } : undefined}>
        <div className="w-10 h-10 rounded-lg bg-white border border-line grid place-items-center"><Users size={16} /></div>
        <div className="flex-1 min-w-0"><div className="font-semibold text-[14px]">{o.text}</div>
          <div className="t-small">{i === 0 ? "Best fit. " : ""}{o.names.length > 1 ? "Tables are pushed together. " : ""}Stay about {res.stayMin} min{o.freeUntil ? `, booked again at ${hm(o.freeUntil)}` : ""}</div></div>
        <button className="btn btn-primary" onClick={() => seat(o)}>Seat here</button>
      </div>)}
      {res && !res.options.length && <div className="rounded-xl p-3 bg-alt text-[13.5px]"><b>{res.message}</b>
        <div className="mt-2 flex gap-2 flex-wrap"><button className="btn btn-primary" onClick={() => openWait(guests)}>Add to waiting list</button></div>
        {res.nextFree && <div className="mt-2 flex gap-2 flex-wrap"><button className="btn" onClick={() => openBook(guests, res.nextFree.at)}>Book {hm(res.nextFree.at)} for them</button><span className="t-small self-center">Waiting time about {res.nextFree.minutes} min</span></div>}</div>}
    </div>
  </Modal>;
}

/** Bookings: choose the day and party, then a free time. The table is picked for you. */
export function BookDialog({ branchId, preset, onClose, onDone }: { branchId: string; preset?: { guests?: number; at?: string }; onClose: () => void; onDone: () => void }) {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const [guests, setGuests] = useState(preset?.guests ?? 2); const [date, setDate] = useState(preset?.at ? new Date(new Date(preset.at).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : today);
  const [at, setAt] = useState<string>(preset?.at ?? ""); const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [note, setNote] = useState("");
  const [sl, setSl] = useState<any>(null); const [err, setErr] = useState(""); const { run } = useAct();
  useEffect(() => { let live = true; setErr(""); rpc<any>("floor.slots", { branchId, guests, date }).then((r) => live && setSl(r)).catch((e) => { if (live) { setSl(null); setErr(e.message); } }); return () => { live = false; }; }, [branchId, guests, date]);
  const chosen = sl?.slots.find((x: any) => x.at === at);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    if (!name.trim()) return setErr("Enter the guest name"); if (!at) return setErr("Pick a time"); if (phone && !/^[6-9]\d{9}$/.test(phone)) return setErr("Enter a 10 digit mobile number");
    const r = await run(() => rpc<any>("floor.reserve", { branchId, name, phone: phone || undefined, guests, at, note: note || undefined, tableIds: chosen?.tableIds }), "Booked");
    if (r) { onDone(); onClose(); }
  }
  return <Modal title="New booking" onClose={onClose} wide>
    <form onSubmit={go} className="grid gap-4">
      <div className="grid sm:grid-cols-2 gap-4">
        <div><label className="lbl">Guest name</label><input className="field" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
        <div><label className="lbl">Mobile number</label><input className="field" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="Optional" /></div>
      </div>
      <div className="grid sm:grid-cols-2 gap-4 items-end">
        <div><label className="lbl">How many guests</label><Stepper value={guests} onChange={(n) => { setGuests(n); setAt(""); }} label="Guests" /></div>
        <div><label className="lbl">Day</label><input className="field" type="date" min={today} value={date} onChange={(e) => { setDate(e.target.value); setAt(""); }} /></div>
      </div>
      <div>
        <label className="lbl">Pick a time {sl && <span className="font-normal text-ink3">(a meal for {guests} takes about {sl.stayMin} min, and {sl.bufferMin} min is kept free between two parties)</span>}</label>
        <div className="flex flex-wrap gap-2 max-h-[150px] overflow-y-auto" role="listbox" aria-label="Times">
          {sl?.slots.map((x: any) => <button key={x.at} type="button" role="option" aria-selected={at === x.at} disabled={!x.ok} title={x.ok ? x.text : x.why} className={`chip ${at === x.at ? "on" : ""} disabled:opacity-40 disabled:line-through`} onClick={() => setAt(x.at)}>{hm(x.at)}</button>)}
        </div>
        {sl && !sl.slots.some((x: any) => x.ok) && <div className="t-small mt-2">Nothing is free on this day for {guests}. Try another day.</div>}
        {chosen?.text && <div className="t-small mt-2">Table: <b>{chosen.text}</b></div>}
      </div>
      <div><label className="lbl">Note</label><input className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Birthday, high chair, window seat" /></div>
      {err && <div className="rounded-xl p-3 text-[13px] font-semibold" role="alert" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>{err}</div>}
      <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn btn-primary">Book table</button></div>
    </form>
  </Modal>;
}

/** Branch rules for stay times and gaps. */
export function RulesDialog({ branchId, rules, onClose, onDone }: { branchId: string; rules: Record<string, any>; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<Record<string, any>>(rules); const { run } = useAct();
  const F: [string, string, string][] = [["buffer_min", "Gap between two parties (minutes)", "Time kept free to clean and reset"], ["grace_min", "Wait for a late guest (minutes)", "After this the booking is released"],
    ["dur_small", "Stay for 1 to 2 guests (minutes)", ""], ["dur_mid", "Stay for 3 to 4 guests (minutes)", ""], ["dur_large", "Stay for 5 to 6 guests (minutes)", ""], ["dur_group", "Stay for 7 or more (minutes)", ""],
    ["paid_to_clean_min", "Paid table needs cleaning after (minutes)", ""], ["auto_free_min", "Cleaned table turns free after (minutes)", "0 means staff mark it free"], ["max_join", "Most tables joined together", ""],
    ["open_hour", "Bookings open from (hour, 0 to 23)", ""], ["close_hour", "Meals must end by (hour, 1 to 24)", ""], ["max_days_ahead", "Bookings open this many days ahead", ""]];
  return <Modal title="Seating and booking rules" onClose={onClose} wide>
    <form className="grid sm:grid-cols-2 gap-4" onSubmit={async (e) => { e.preventDefault(); if (await run(() => rpc("floor.setRules", { branchId, rules: v }), "Rules saved")) { onDone(); onClose(); } }}>
      {F.map(([k, l, h]) => <div key={k}><label className="lbl">{l}</label><input className="field num" type="number" min={0} value={v[k] ?? 0} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} />{h && <div className="t-small mt-1">{h}</div>}</div>)}
      <div className="sm:col-span-2"><label className="lbl">Message guests by</label><select className="field" value={v.notify_channel ?? "off"} onChange={(e) => setV({ ...v, notify_channel: e.target.value })}><option value="off">Off. Staff tell guests themselves</option><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option></select><div className="t-small mt-1">Guests with a mobile number are told when they join the waiting list, when their table is ready, when a booking is made or cancelled. The server needs the message provider keys first. See the README.</div></div>
      <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Close</button><button className="btn btn-primary">Save rules</button></div>
    </form>
  </Modal>;
}
