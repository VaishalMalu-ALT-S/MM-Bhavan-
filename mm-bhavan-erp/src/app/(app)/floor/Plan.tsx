"use client";
import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Save, X } from "lucide-react";
import { inr, rpc } from "@/lib/api";
import { useAct } from "@/components/kit";

const CW = 1000;   // canvas width in layout units
type P = { x: number; y: number };
const wOf = (t: any) => (t.seats >= 7 ? 200 : 140);
/** Tables nobody has placed yet are laid out in a tidy grid so editing starts from something sensible. */
export function posOf(t: any, i: number, pos: Record<string, P>): P {
  if (pos[t.id]) return pos[t.id];
  if (t.placed) return { x: t.x, y: t.y };
  const cols = 5; return { x: 40 + (i % cols) * 190, y: 60 + Math.floor(i / cols) * 190 };
}

function Chair({ x, y, r }: { x: number; y: number; r: number }) { return <span className="absolute rounded-[5px]" style={{ left: x - 9, top: y - 6, width: 18, height: 12, background: "#4B4F4C", transform: `rotate(${r}deg)`, boxShadow: "0 2px 3px rgba(0,0,0,.25)" }} />; }
function Plant({ className = "" }: { className?: string }) { return <span className={`absolute w-9 h-9 rounded-full ${className}`} style={{ background: "radial-gradient(circle at 35% 35%, #5FA35F, #2E6B3A 70%)", boxShadow: "0 3px 6px rgba(0,0,0,.2)" }} aria-hidden="true" />; }
export function TableShape({ t, c, late, onClick }: { t: any; c: { bg: string; fg: string; label: string }; late: boolean; onClick: () => void }) {
  const n = Math.max(1, Math.min(12, t.seats)); const W = n >= 7 ? 200 : 140, H = 140; const cx = W / 2, cy = H / 2;
  const round = n >= 5 && n <= 6; const long = n >= 7;
  const tw = long ? 130 : round ? 64 : 58, th = long ? 56 : round ? 64 : 58;
  const chairs: { x: number; y: number; r: number }[] = [];
  if (round) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 - Math.PI / 2, R = 46; chairs.push({ x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R, r: (a * 180) / Math.PI + 90 }); }
  else if (long) { const top = Math.ceil(n / 2), bot = n - top; for (let i = 0; i < top; i++) chairs.push({ x: cx - 52 + (104 / Math.max(1, top - 1)) * i, y: cy - 40, r: 0 }); for (let i = 0; i < bot; i++) chairs.push({ x: cx - 52 + (104 / Math.max(1, bot - 1)) * i, y: cy + 40, r: 180 }); }
  else { const pos = n <= 2 ? [[0, -1], [0, 1]] : [[0, -1], [0, 1], [-1, 0], [1, 0]]; for (let i = 0; i < Math.min(n, pos.length); i++) { const [dx, dy] = pos[i]; chairs.push({ x: cx + dx * 40, y: cy + dy * 40, r: dx ? 90 : dy > 0 ? 180 : 0 }); } }
  return (
    <button className="relative press group" style={{ width: W, height: H + 22 }} onClick={onClick} aria-label={`Table ${t.name}, ${c.label}, ${t.seats} seats`}>
      <span className="absolute inset-x-0 top-0" style={{ height: H }}>
        {chairs.map((k, i) => <Chair key={i} {...k} />)}
        <span className="absolute grid place-items-center text-center transition-transform group-hover:scale-105" style={{ left: cx - tw / 2, top: cy - th / 2, width: tw, height: th, borderRadius: round ? "50%" : 10, background: `linear-gradient(145deg, #fff, ${c.bg})`, border: `2.5px solid ${c.fg}`, color: c.fg, boxShadow: "0 8px 14px -6px rgba(60,45,10,.35)" }}>
          <span className="leading-none"><span className="block font-bold text-[15px]">{t.name}</span>{t.order ? <span className="block text-[10.5px] font-bold num mt-0.5">{inr(t.order.total)}</span> : <span className="block text-[10.5px] font-semibold mt-0.5">{t.seats} seats</span>}</span>
        </span>
        {(late || t.overdue) && <span className="absolute w-3 h-3 rounded-full bg-[#B3261E] ring-2 ring-white" style={{ left: cx + tw / 2 - 6, top: cy - th / 2 - 6 }} title="Long stay" />}
      </span>
      <span className="absolute bottom-0 inset-x-0 text-center"><span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: t.overdue ? "#FBE6E4" : c.bg, color: t.overdue ? "#B3261E" : c.fg }}>{t.reservation?.hold && t.status === "reserved" ? `Held for ${t.reservation.name}` : t.joined_to ? `Joined with ${t.joined_to}` : t.status === "free" && t.free_for_min != null && t.free_for_min < 240 ? `Free for ${t.free_for_min}m` : `${c.label}${t.minutes != null && t.status !== "free" ? ` · ${t.minutes}m` : ""}${t.overdue ? " · over time" : ""}`}</span></span>
    </button>
  );
}

export function Plan({ areas, tables, tone, areaFilter, edit, pos, setPos, selId, onPick, areaTools }: { areas: any[]; tables: any[]; tone: Record<string, { bg: string; fg: string; label: string }>; areaFilter: string; edit: boolean; pos: Record<string, P>; setPos: (f: (p: Record<string, P>) => Record<string, P>) => void; selId: string | null; onPick: (t: any) => void; areaTools: (a: any) => React.ReactNode }) {
  const drag = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; max: P } | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => { const d = drag.current; if (!d) return; const dx = e.clientX - d.sx, dy = e.clientY - d.sy; if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
      if (d.moved) setPos((p) => ({ ...p, [d.id]: { x: Math.min(d.max.x, Math.max(0, Math.round((d.ox + dx) / 10) * 10)), y: Math.min(d.max.y, Math.max(0, Math.round((d.oy + dy) / 10) * 10)) } })); };
    const up = () => { drag.current = null; };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [setPos]);
  const free = tables.filter((t) => !areas.some((a) => a.id === t.area_id));
  return <div className="space-y-5">
    {areas.filter((a) => areaFilter === "all" || a.id === areaFilter).map((a, ai) => {
      const list = tables.filter((t) => t.area_id === a.id); const all = tables.filter((t) => t.area_id === a.id);
      if (!list.length && !edit) return null;
      const ps = list.map((t, i) => posOf(t, i, pos)); const h = Math.max(a.height ?? 380, ...ps.map((p) => p.y + 175));
      return <section key={a.id} className={`relative rounded-2xl border overflow-hidden ${edit ? "border-dashed" : "border-line"}`} style={{ background: "repeating-linear-gradient(90deg, #F8F4EA 0 118px, #EFE8D8 118px 120px)" }} aria-label={a.name}>
        <div className="flex items-center gap-2 px-3 pt-3 pb-1 flex-wrap relative z-10"><span className="text-[12px] font-bold px-3 py-1 rounded-md bg-white border border-line shadow-sm">{a.name}</span>{areaTools(a)}</div>
        <div className="overflow-x-auto"><div className="relative" style={{ width: CW, height: h - 36, minWidth: CW }}>
          {!edit && <><span className="absolute w-7 h-7 rounded-full right-2 top-1" style={{ background: "radial-gradient(circle at 35% 35%, #5FA35F, #2E6B3A 70%)" }} aria-hidden="true" /><span className={`absolute w-7 h-7 rounded-full ${ai % 2 ? "left-1 bottom-1" : "right-2 bottom-1"}`} style={{ background: "radial-gradient(circle at 35% 35%, #5FA35F, #2E6B3A 70%)" }} aria-hidden="true" /></>}
          {edit && <div className="absolute inset-0 pointer-events-none opacity-60" style={{ backgroundImage: "radial-gradient(#C9BFA3 1px, transparent 1px)", backgroundSize: "20px 20px" }} />}
          {list.map((t, i) => { const p = ps[i], c = tone[t.status] ?? tone.free, late = t.minutes != null && t.minutes > 75 && t.status !== "free"; const sel = edit && selId === t.id;
            return <div key={t.id} className={`absolute ${edit ? "cursor-grab active:cursor-grabbing touch-none" : ""} ${sel ? "rounded-xl ring-2 ring-[var(--primary)] ring-offset-2" : ""}`} style={{ left: p.x, top: p.y, width: wOf(t), zIndex: sel ? 5 : 1 }}
              onPointerDown={edit ? (e) => { e.preventDefault(); drag.current = { id: t.id, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, max: { x: CW - wOf(t), y: h - 36 - 160 } }; onPick(t); } : undefined}>
              <div className={edit ? "pointer-events-none" : ""}><TableShape t={t} c={c} late={late} onClick={() => onPick(t)} /></div>
            </div>; })}
        </div></div>
        {!list.length && edit && <div className="text-center t-small pb-6">No tables here yet. Use Add table.</div>}
      </section>; })}
    {free.length > 0 && <div className="flex flex-wrap gap-4">{free.map((t) => <TableShape key={t.id} t={t} c={tone[t.status] ?? tone.free} late={false} onClick={() => onPick(t)} />)}</div>}
  </div>;
}

export function EditBar({ branchId, areas, tables, pos, onSaved, onCancel }: { branchId: string; areas: any[]; tables: any[]; pos: Record<string, P>; onSaved: () => void; onCancel: () => void }) {
  const { run } = useAct();
  async function save() {
    const positions = areas.flatMap((a) => tables.filter((t) => t.area_id === a.id).map((t, i) => ({ id: t.id, ...posOf(t, i, pos) })));
    if (!positions.length) return onSaved();
    if (await run(() => rpc("floor.saveLayout", { branchId, positions }), "Layout saved")) onSaved();
  }
  return <div className="flex items-center gap-3 flex-wrap rounded-xl px-4 py-3 mb-4 border border-[var(--primary)]" style={{ background: "var(--primary-soft)" }}>
    <div className="flex-1 min-w-[220px]"><div className="font-bold text-[14px]">Editing the floor</div><div className="t-small">Drag a table to move it. Tap a table to rename it or change its seats. Tables placed side by side in a row can be joined for big groups.</div></div>
    <button className="btn" onClick={onCancel}><X size={15} />Discard changes</button><button className="btn btn-primary" onClick={save}><Save size={15} />Save layout</button>
  </div>;
}

export function AreaTools({ a, branchId, onChange }: { a: any; branchId: string; onChange: () => void }) {
  const { run } = useAct(); const [name, setName] = useState(a.name); const [h, setH] = useState(a.height ?? 380);
  useEffect(() => { setName(a.name); setH(a.height ?? 380); }, [a.name, a.height]);
  const upd = async (patch: any) => { if (await run(() => rpc("floor.updateArea", { id: a.id, ...patch }))) onChange(); else { setName(a.name); setH(a.height); } };
  const n = async () => { const used = new Set<string>(); const r = await run(() => rpc<any>("floor.state", { branchId })); (r?.tables ?? []).forEach((t: any) => used.add(t.name.toLowerCase())); let k = 1; const p = (a.name[0] ?? "T").toUpperCase(); while (used.has(`${p}${k}`.toLowerCase())) k++; if (await run(() => rpc("floor.addTable", { branchId, areaId: a.id, name: `${p}${k}`, seats: 4, x: 40, y: 60 }), "Table added")) onChange(); };
  return <div className="flex items-center gap-2 flex-wrap bg-white/90 rounded-md border border-line px-2 py-1">
    <input className="field !py-1 !text-[12.5px] !w-[150px]" aria-label="Area name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== a.name && upd({ name })} />
    <label className="text-[12px] text-ink3 flex items-center gap-1">Height<input className="field num !py-1 !text-[12.5px] !w-[78px]" type="number" step={20} min={240} max={1600} value={h} onChange={(e) => setH(Number(e.target.value))} onBlur={() => h !== a.height && upd({ height: h })} /></label>
    <button className="btn !py-1 !text-[12.5px]" onClick={n}><Plus size={14} />Add table</button>
    <button className="btn !py-1 !text-[12.5px]" onClick={async () => { if (confirm(`Remove the area ${a.name}? It must be empty.`) && await run(() => rpc("floor.deleteArea", { id: a.id }), "Area removed")) onChange(); }} aria-label={`Remove area ${a.name}`}><Trash2 size={14} /></button>
  </div>;
}

export function EditPanel({ branchId, data, selId, setSelId, onChange }: { branchId: string; data: any; selId: string | null; setSelId: (s: string | null) => void; onChange: () => void }) {
  const { run } = useAct(); const t = data.tables.find((x: any) => x.id === selId);
  const [name, setName] = useState(""); const [seats, setSeats] = useState(4);
  useEffect(() => { if (t) { setName(t.name); setSeats(t.seats); } }, [t?.id, t?.name, t?.seats]);
  const [areaName, setAreaName] = useState("");
  const upd = async (patch: any, ok?: string) => { if (await run(() => rpc("floor.updateTable", { id: t.id, ...patch }), ok)) onChange(); else { setName(t.name); setSeats(t.seats); } };
  return <div className="grid md:grid-cols-2 gap-4 mt-5">
    <div className="card p-4">
      <div className="font-bold text-[14px] mb-3">{t ? `Table ${t.name}` : "Selected table"}</div>
      {!t ? <div className="t-small">Tap a table on the floor to change it.</div> : <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <div><label className="lbl">Name</label><input className="field" value={name} maxLength={12} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== t.name && upd({ name })} /></div>
          <div><label className="lbl">Seats</label><input className="field num" type="number" min={1} max={20} value={seats} onChange={(e) => setSeats(Number(e.target.value))} onBlur={() => seats !== t.seats && upd({ seats })} /></div>
        </div>
        <div><label className="lbl">Area</label><select className="field" value={t.area_id} onChange={(e) => upd({ areaId: e.target.value }, "Table moved to the new area")}>{data.areas.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={t.joinable} onChange={(e) => upd({ joinable: e.target.checked })} />Can be pushed together with a table beside it</label>
        <div className="flex gap-2"><button className="btn" onClick={async () => { if (confirm(`Remove table ${t.name}?`) && await run(() => rpc("floor.deleteTable", { id: t.id }), "Table removed")) { setSelId(null); onChange(); } }}><Trash2 size={15} />Remove table</button></div>
      </div>}
    </div>
    <div className="card p-4">
      <div className="font-bold text-[14px] mb-3">Add an area</div>
      <div className="flex gap-2"><input className="field" placeholder="For example Terrace or Private room" value={areaName} onChange={(e) => setAreaName(e.target.value)} /><button className="btn btn-primary" onClick={async () => { if (areaName.trim() && await run(() => rpc("floor.addArea", { branchId, name: areaName }), "Area added")) { setAreaName(""); onChange(); } }}><Plus size={15} />Add area</button></div>
      <div className="t-small mt-3">Moving a table between areas, changing seats or removing a table is only allowed when it is free and has no booking. A table with past bills can be renamed but not deleted.</div>
    </div>
  </div>;
}
