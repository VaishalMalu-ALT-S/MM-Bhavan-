"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Clock, Users, CalendarPlus, Merge, ArrowRightLeft, UserPlus, Settings2, LayoutGrid } from "lucide-react";
import { inr, rpc, useEvents, useLoad, dt } from "@/lib/api";
import { Confirm, DataTable, FormDialog, Loading, Modal, Seg, Status, opts, useApp, useAct, Empty, Pill } from "@/components/kit";
import { PageHeader } from "@/components/ui";
import { SeatDialog, BookDialog, RulesDialog } from "./Dialogs";
import { Plan, AreaTools, EditPanel, EditBar } from "./Plan";
import { WaitingList } from "./Waiting";

const TONE: Record<string, { bg: string; fg: string; label: string }> = {
  free: { bg: "#E2F3E9", fg: "#1B7F4B", label: "Free" }, seated: { bg: "#E5EEF8", fg: "#1F5FA8", label: "Seated" }, ordered: { bg: "#FBEFD5", fg: "#A86400", label: "Ordered" },
  served: { bg: "#EAF1DD", fg: "#4F7A1B", label: "Served" }, bill_printed: { bg: "#F5ECD9", fg: "#986F2A", label: "Bill printed" }, paid: { bg: "#E3F0EA", fg: "#02553B", label: "Paid" },
  needs_cleaning: { bg: "#EEE9F3", fg: "#6B4E8A", label: "Needs cleaning" }, reserved: { bg: "#FBE6E4", fg: "#B3261E", label: "Reserved" },
};
const NEXT: Record<string, string[]> = { free: ["seated", "reserved"], reserved: ["seated", "free"], seated: ["ordered"], ordered: ["served"], served: ["bill_printed"], bill_printed: ["paid"], paid: ["needs_cleaning"], needs_cleaning: ["free"] };


function Timeline({ tables, rows }: { tables: any[]; rows: any[] }) {
  const H0 = 10, H1 = 23, span = H1 - H0; const today = new Date().toDateString();
  const mine = rows.filter((r) => r.status === "held" && new Date(r.at).toDateString() === today && r.tables?.length);
  return <div className="border border-line rounded-xl overflow-x-auto mb-5 bg-white"><div style={{ minWidth: 760 }}>
    <div className="grid" style={{ gridTemplateColumns: "110px 1fr" }}><div className="p-2 text-[12px] font-bold text-ink3 border-b border-line">Today</div><div className="grid border-b border-line" style={{ gridTemplateColumns: `repeat(${span},1fr)` }}>{Array.from({ length: span }, (_, i) => <div key={i} className="text-[11px] font-semibold text-ink3 p-2 border-l border-line">{String(H0 + i).padStart(2, "0")}:00</div>)}</div></div>
    {tables.map((t) => <div key={t.id} className="grid" style={{ gridTemplateColumns: "110px 1fr" }}><div className="px-2 py-2.5 text-[13px] font-semibold border-b border-line">{t.name}</div>
      <div className="relative border-b border-line" style={{ backgroundImage: `repeating-linear-gradient(90deg, transparent 0, transparent calc(100%/${span} - 1px), #EEF0ED calc(100%/${span} - 1px), #EEF0ED calc(100%/${span}))` }}>
        {mine.filter((r) => (r.tables ?? []).includes(t.name)).map((r) => { const d = new Date(r.at); const st = (d.getHours() + d.getMinutes() / 60 - H0) / span * 100; return <span key={r.id} className="absolute top-1 bottom-1 rounded-md px-1.5 text-[11px] font-semibold text-white flex items-center overflow-hidden whitespace-nowrap" style={{ left: `${Math.max(0, st)}%`, width: `${(((r.duration_min ?? 60) / 60) / span) * 100}%`, background: "var(--primary)" }}>{r.name} · {r.guests}</span>; })}
      </div></div>)}
  </div></div>;
}

export default function Floor() {
  const { branchId, can } = useApp();
  const { data, error, loading, reload } = useLoad<any>(branchId ? "floor.state" : null, { branchId }, [branchId]);
  const [tab, setTab] = useState<"map" | "res" | "wait">("map"); const [waitGuests, setWaitGuests] = useState<number | undefined>(undefined); const [sel, setSel] = useState<any>(null); const [area, setArea] = useState("all");
  const [form, setForm] = useState<null | "reserve" | "transfer" | "merge">(null); const [edit, setEdit] = useState(false); const [pos, setPos] = useState<Record<string, { x: number; y: number }>>({}); const [selId, setSelId] = useState<string | null>(null); const [seatOpen, setSeatOpen] = useState(false); const [book, setBook] = useState<null | { guests?: number; at?: string }>(null); const [rulesOpen, setRulesOpen] = useState(false);
  const res = useLoad<any[]>(tab === "res" ? "floor.reservations" : null, { branchId }, [branchId, tab]);
  const caps = useLoad<any[]>(branchId ? "floor.captains" : null, { branchId }, [branchId]);
  const { run } = useAct();
  const waitl = useLoad<any>(branchId ? "wait.list" : null, { branchId }, [branchId]);
  useEvents(["order", "kot", "table"], () => { reload(); waitl.reload(); });
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const t of data?.tables ?? []) c[t.status] = (c[t.status] ?? 0) + 1; return c; }, [data]);
  if (loading) return <Loading />; if (!data) return <Loading error={error} retry={reload} />;
  const tables = data.tables.filter((t: any) => area === "all" || t.area_id === area);
  const act = (fn: () => Promise<any>, ok: string) => run(async () => { await fn(); await reload(); setSel(null); }, ok);
  return (
    <>
      <PageHeader title="Floor and Tables" sub="Live status of every table. Tap a table for its actions." actions={can("floor", "E") && <div className="flex flex-wrap gap-2">{can("floor", "A") && !edit && <button className="btn" onClick={() => setEdit(true)}><LayoutGrid size={15} />Edit layout</button>}{can("floor", "A") && !edit && <button className="btn" onClick={() => setRulesOpen(true)} aria-label="Seating rules"><Settings2 size={15} />Rules</button>}<button className="btn" onClick={() => setBook({})}><CalendarPlus size={15} />New booking</button><button className="btn btn-primary" onClick={() => setSeatOpen(true)}><UserPlus size={15} />Seat a party</button></div>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "map", label: "Tables" }, { id: "res", label: "Reservations" }, { id: "wait", label: "Waiting list", count: waitl.data?.stats.waiting || undefined }]} />
      {tab === "wait" && <WaitingList branchId={branchId!} data={waitl.data} reload={() => { waitl.reload(); reload(); }} guests={waitGuests} canEdit={can("floor", "E")} />}
      {tab === "map" && <>
        <div className="flex flex-wrap gap-2 mb-3">{Object.entries(TONE).map(([k, v]) => <span key={k} className="badge" style={{ background: v.bg, color: v.fg }}>{v.label} {counts[k] ?? 0}</span>)}</div>
        <div className="flex gap-2 mb-4 overflow-x-auto"><button className={`chip press ${area === "all" ? "on" : ""}`} onClick={() => setArea("all")}>All areas</button>{data.areas.map((a: any) => <button key={a.id} className={`chip press ${area === a.id ? "on" : ""}`} onClick={() => setArea(a.id)}>{a.name}</button>)}</div>
        {!tables.length && <Empty text="No tables set up for this branch. Add them in Branch Setup." />}
        {edit && <EditBar branchId={branchId!} areas={data.areas} tables={data.tables} pos={pos} onSaved={() => { setPos({}); setEdit(false); setSelId(null); reload(); }} onCancel={() => { setPos({}); setEdit(false); setSelId(null); }} />}
        <Plan areas={data.areas} tables={tables} tone={TONE} areaFilter={area} edit={edit} pos={pos} setPos={setPos} selId={selId} onPick={(t) => (edit ? setSelId(t.id) : setSel(t))} areaTools={(a: any) => edit ? <AreaTools a={a} branchId={branchId!} onChange={reload} /> : null} />
        {edit && <EditPanel branchId={branchId!} data={data} selId={selId} setSelId={setSelId} onChange={reload} />}
      </>}
      {tab === "res" && (res.loading ? <Loading /> : <><Timeline tables={data.tables} rows={res.data ?? []} /><DataTable rows={res.data ?? []} empty="No upcoming reservations." cols={[
        { key: "name", label: "Guest" }, { key: "phone", label: "Phone" }, { key: "guests", label: "Guests", right: true }, { key: "at", label: "When", render: (r: any) => dt(r.at) }, { key: "table", label: "Table", render: (r: any) => r.table_name ?? "Not assigned" }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> },
        { key: "x", label: "", render: (r: any) => can("floor", "E") ? <div className="flex flex-wrap gap-2 justify-end">
          {(r.status === "held" || r.status === "no_show") && <button className="btn btn-primary !py-1" onClick={() => act(() => rpc("floor.seat", { branchId, reservationId: r.id }).then(() => { res.reload(); }), `${r.name} seated`)}>Seat now</button>}
          <button className="btn !py-1" onClick={() => act(() => rpc("floor.cancelReservation", { id: r.id }).then(res.reload), "Booking cancelled")}>Cancel</button></div> : null }]} /></>)}

      {sel && !form && <Modal title={`Table ${sel.name}`} onClose={() => setSel(null)} small>
        <div className="flex items-center gap-2 mb-3"><Pill tone="info">{sel.area}</Pill><span className="badge" style={{ background: TONE[sel.status]?.bg, color: TONE[sel.status]?.fg }}>{TONE[sel.status]?.label}</span><span className="t-small">{sel.seats} seats</span></div>
        {sel.order && <div className="rounded-xl bg-alt p-3 mb-3 text-[13px]"><b>{inr(sel.order.total)}</b> · {sel.order.items} items{sel.order.billNo ? ` · Bill ${sel.order.billNo}` : ""}<div className="t-small">Unpaid {inr(sel.order.unpaid, 2)}</div></div>}
        <div className="grid gap-2">
          {can("pos", "E") && <Link href={sel.order ? `/pos?order=${sel.order.id}` : `/pos?table=${sel.id}`} className="btn btn-primary touch justify-center">{sel.order ? "Open order" : "Start order"}</Link>}
          {can("floor", "E") && <>
            {(NEXT[sel.status] ?? []).filter((n) => !(sel.order && ["free"].includes(n))).map((n) => <button key={n} className="btn touch justify-center" onClick={() => act(() => rpc("floor.setStatus", { tableId: sel.id, status: n, covers: sel.seats }), `Table ${sel.name} is now ${TONE[n].label.toLowerCase()}`)}>Mark {TONE[n].label.toLowerCase()}</button>)}
            <select className="field touch" value={sel.captain_id ?? ""} onChange={(e) => act(() => rpc("floor.captain", { tableId: sel.id, captainId: e.target.value || null }), "Captain assigned")} aria-label="Captain"><option value="">No captain</option>{(caps.data ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            {sel.order && <button className="btn touch justify-center" onClick={() => setForm("transfer")}><ArrowRightLeft size={15} />Move to another table</button>}
            {sel.order && <button className="btn touch justify-center" onClick={() => setForm("merge")}><Merge size={15} />Merge with another table</button>}</>}
        </div>
      </Modal>}
      {seatOpen && <SeatDialog branchId={branchId!} onClose={() => setSeatOpen(false)} onDone={() => { reload(); res.reload(); }} openBook={(guests, at) => { setSeatOpen(false); setBook({ guests, at }); }} openWait={(guests) => { setSeatOpen(false); setWaitGuests(guests); setTab("wait"); }} />}
      {book && <BookDialog branchId={branchId!} preset={book} onClose={() => setBook(null)} onDone={() => { res.reload(); reload(); }} />}
      {rulesOpen && <RulesDialog branchId={branchId!} rules={data.rules} onClose={() => setRulesOpen(false)} onDone={reload} />}
      {form === "transfer" && sel && <FormDialog title={`Move ${sel.name}`} submit="Move order" onClose={() => { setForm(null); setSel(null); }} fields={[{ key: "to", label: "Move to (free table)", type: "select", required: true, options: data.tables.filter((t: any) => t.status === "free" && !t.order).map((t: any) => ({ v: t.id, l: t.name })) }]} onSubmit={async (v) => { await rpc("order.transferTable", { fromTableId: sel.id, toTableId: v.to }); reload(); }} />}
      {form === "merge" && sel && <FormDialog title={`Merge ${sel.name}`} submit="Merge" onClose={() => { setForm(null); setSel(null); }} fields={[{ key: "into", label: "Merge into (table with an order)", type: "select", required: true, options: data.tables.filter((t: any) => t.order && t.id !== sel.id).map((t: any) => ({ v: t.id, l: t.name })) }]} onSubmit={async (v) => { await rpc("order.mergeTables", { fromTableId: sel.id, intoTableId: v.into }); reload(); }} />}
    </>
  );
}
