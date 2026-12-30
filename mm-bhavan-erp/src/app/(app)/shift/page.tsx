"use client";
import { useState } from "react";
import { Printer, ArrowDownToLine, ArrowUpFromLine, PiggyBank, Lock, RotateCcw, Moon } from "lucide-react";
import { inr, rpc, useLoad, dt, dd } from "@/lib/api";
import { Busy, DataTable, FormDialog, Loading, Modal, Seg, Stat, Status, useApp, useAct, Empty, Pill } from "@/components/kit";
import { DenomCounter, denomTotal } from "@/components/Denoms";
import { PageHeader } from "@/components/ui";

export default function Shift() {
  const { branchId, can, guarded, toast, me } = useApp();
  const counters = useLoad<any>(branchId ? "pos.catalog" : null, { branchId }, [branchId]);
  const cur = useLoad<any[]>(branchId ? "shift.current" : null, { branchId }, [branchId]);
  const hist = useLoad<any[]>(branchId ? "shift.history" : null, {}, [branchId]);
  const [tab, setTab] = useState<"now" | "history" | "day">("now");
  const [open, setOpen] = useState<any>(null); const [close, setClose] = useState<any>(null); const [move, setMove] = useState<any>(null); const [rep, setRep] = useState<any>(null);
  const reloadAll = () => { cur.reload(); hist.reload(); counters.reload(); };
  const { run } = useAct();
  if (!counters.data || !cur.data) return <Loading error={counters.error ?? cur.error} retry={reloadAll} />;
  const openShifts = cur.data.filter((s) => s.status === "open");
  const free = counters.data.counters.filter((c: any) => !openShifts.some((s) => s.counter_id === c.id));
  return (
    <>
      <PageHeader title="Cashier Shift" sub="Open with a counted float, bill, then close with a counted drawer. Every difference is recorded." actions={can("shift", "A") && <button className="btn" onClick={() => setTab("day")}><Moon size={15} />Day end</button>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "now", label: "Open shifts", count: openShifts.length }, { id: "history", label: "History" }, ...(can("shift", "A") ? [{ id: "day" as const, label: "Day end" }] : [])]} />
      {tab === "now" && <>
        <div className="grid gap-4 lg:grid-cols-2">
          {openShifts.map((s) => <section key={s.id} className="card p-5">
            <div className="flex items-center gap-2 mb-1"><h2 className="t-h2 flex-1">{s.counter_name} · Shift {s.no}</h2><Pill tone="success">Open</Pill></div>
            <p className="t-small mb-3">{s.cashier_name} since {dt(s.opened_at)}</p>
            <div className="flex flex-wrap gap-3 mb-4"><Stat label="FLOAT" value={inr(s.cash.float)} /><Stat label="CASH SALES" value={inr(s.cash.cashSales)} /><Stat label="EXPECTED IN DRAWER" value={inr(s.cash.expected, 2)} /></div>
            <div className="flex flex-wrap gap-2">
              <button className="btn" onClick={() => setMove({ shift: s, kind: "cash_in" })}><ArrowDownToLine size={15} />Cash in</button>
              <button className="btn" onClick={() => setMove({ shift: s, kind: "cash_out" })}><ArrowUpFromLine size={15} />Cash out</button>
              <button className="btn" onClick={() => setMove({ shift: s, kind: "drop" })}><PiggyBank size={15} />Cash drop</button>
              <button className="btn" onClick={() => run(async () => setRep(await rpc("shift.report", { shiftId: s.id, kind: "X" })))}><Printer size={15} />X report</button>
              <button className="btn btn-primary" onClick={() => setClose(s)}><Lock size={15} />Close shift</button>
            </div></section>)}
          {free.map((c: any) => <section key={c.id} className="card p-5 flex flex-col"><h2 className="t-h2">{c.name}</h2><p className="t-small mb-4">No shift open. Billing on this counter is blocked.</p>{can("shift", "E") ? <button className="btn btn-primary mt-auto self-start" onClick={() => setOpen(c)}>Open shift</button> : <p className="t-small">Ask a cashier or manager to open it.</p>}</section>)}
        </div>
        {!openShifts.length && !free.length && <Empty text="This branch has no counters. Add one in Branch Setup." />}
      </>}
      {tab === "history" && (hist.data ? <DataTable rows={hist.data} cols={[{ key: "no", label: "Shift", render: (r: any) => `#${r.no}` }, { key: "business_date", label: "Date", render: (r: any) => dd(r.business_date) }, { key: "counter", label: "Counter" }, { key: "cashier", label: "Cashier" }, { key: "status", label: "Status", render: (r: any) => <Status v={r.status} /> },
        { key: "expected_cash", label: "Expected", right: true, render: (r: any) => (r.expected_cash != null ? inr(r.expected_cash, 2) : "") }, { key: "counted_total", label: "Counted", right: true, render: (r: any) => (r.counted_total != null ? inr(r.counted_total, 2) : "") },
        { key: "diff", label: "Difference", right: true, render: (r: any) => (r.diff != null ? <span style={{ color: r.diff === 0 ? undefined : "var(--danger)" }}>{inr(r.diff, 2)}</span> : "") },
        { key: "x", label: "", render: (r: any) => <span className="flex gap-2"><button className="btn !py-1" onClick={() => run(async () => setRep(await rpc("shift.report", { shiftId: r.id, kind: r.status === "closed" ? "Z" : "X" })))}>{r.status === "closed" ? "Z report" : "X report"}</button>{r.status === "closed" && can("shift", "A") && <button className="btn !py-1" onClick={() => setMove({ reopen: r })}><RotateCcw size={13} />Reopen</button>}</span> }]} /> : <Loading />)}
      {tab === "day" && <DayEnd branchId={branchId} />}

      {open && <OpenDialog counter={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reloadAll(); toast("Shift opened"); }} />}
      {close && <CloseDialog shift={close} others={openShifts.filter((s) => s.id !== close.id)} onClose={() => setClose(null)} onDone={(z: any) => { setClose(null); reloadAll(); setRep(z); }} />}
      {move?.kind && <FormDialog title={{ cash_in: "Cash in", cash_out: "Cash out", drop: "Cash drop to safe" }[move.kind as string]!} onClose={() => setMove(null)} fields={[{ key: "amount", label: "Amount", type: "number", min: 1, required: true }, { key: "reason", label: "Reason", required: true }]} onSubmit={async (v) => { await rpc("shift.cashMove", { shiftId: move.shift.id, kind: move.kind, ...v }); reloadAll(); }} />}
      {move?.reopen && <FormDialog title={`Reopen shift ${move.reopen.no}`} onClose={() => setMove(null)} submit="Reopen" fields={[{ key: "reason", label: "Reason", required: true }]} onSubmit={async (v) => { const r = await guarded("shift.reopen", { shiftId: move.reopen.id, reason: v.reason }, "Reopening a closed shift"); if (!r) throw new Error("Not reopened"); reloadAll(); }} />}
      {rep && <ReportDialog r={rep} onClose={() => setRep(null)} />}
    </>
  );
}

function OpenDialog({ counter, onClose, onDone }: { counter: any; onClose: () => void; onDone: () => void }) {
  const [c, setC] = useState<Record<string, number>>({}); const { run, busy } = useAct();
  return <Modal title={`Open shift on ${counter.name}`} onClose={onClose} wide>
    <p className="t-small mb-3">Count the opening float in the drawer. Billing starts once the shift is open.</p><DenomCounter value={c} onChange={setC} />
    <div className="flex justify-end gap-2 mt-4"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} disabled={denomTotal(c) <= 0 && false} onClick={async () => { if (await run(() => rpc("shift.open", { counterId: counter.id, floatCounts: Object.fromEntries(Object.entries(c).filter(([, v]) => v > 0)) }))) onDone(); }}>Open shift</Busy></div>
  </Modal>;
}

function CloseDialog({ shift, others, onClose, onDone }: { shift: any; others: any[]; onClose: () => void; onDone: (z: any) => void }) {
  const { guarded, toast } = useApp();
  const [c, setC] = useState<Record<string, number>>({}); const [reason, setReason] = useState(""); const [moveTo, setMoveTo] = useState(""); const [busy, setBusy] = useState(false);
  const open = useLoad<any[]>("shift.openOrders", { shiftId: shift.id });
  const counted = denomTotal(c); const diff = Math.round((counted - shift.cash.expected) * 100) / 100;
  async function go() {
    setBusy(true);
    const r = await guarded("shift.close", { shiftId: shift.id, counts: Object.fromEntries(Object.entries(c).filter(([, v]) => v > 0)), reason: reason || undefined, moveOpenOrdersTo: moveTo || undefined }, `The cash difference is ${inr(diff, 2)}, which is above your limit`);
    setBusy(false); if (r) { toast("Shift closed"); onDone(r); }
  }
  return <Modal title={`Close shift ${shift.no}`} onClose={onClose} wide>
    {open.data && open.data.length > 0 && <div className="rounded-xl p-3 mb-3 text-[13px]" style={{ background: "var(--warning-soft)", color: "var(--warning)" }}><b>{open.data.length} open or held order{open.data.length > 1 ? "s" : ""}</b> must be paid, cancelled or moved before closing.{others.length > 0 ? <select className="field mt-2" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Move open orders to"><option value="">Choose a shift to move them to</option>{others.map((o) => <option key={o.id} value={o.id}>{o.counter_name} · Shift {o.no}</option>)}</select> : <span> No other shift is open to take them.</span>}</div>}
    <p className="t-small mb-3">Count every note and coin in the drawer.</p><DenomCounter value={c} onChange={setC} />
    <div className="grid grid-cols-3 gap-3 mt-4 text-center"><Stat label="EXPECTED" value={inr(shift.cash.expected, 2)} /><Stat label="COUNTED" value={inr(counted, 2)} /><Stat label="DIFFERENCE" value={inr(diff, 2)} tone={diff === 0 ? "success" : "danger"} sub={diff === 0 ? "Matches" : diff < 0 ? "Short" : "Over"} /></div>
    {diff !== 0 && <div className="mt-3"><label className="lbl" htmlFor="dr">Reason for the difference</label><input id="dr" className="field" value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
    <div className="flex justify-end gap-2 mt-4"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} onClick={go} disabled={!counted && !Object.keys(c).length}>Close shift</Busy></div>
  </Modal>;
}

export function ReportDialog({ r, onClose }: { r: any; onClose: () => void }) {
  const row = (k: string, v: any) => <div className="flex py-1 text-[13px]"><span className="flex-1 t-small">{k}</span><span className="font-bold num">{v}</span></div>;
  return <Modal title={`${r.kind === "Z" ? "Z" : "X"} report · ${r.counter} · Shift ${r.shiftNo}`} onClose={onClose}>
    <div className="no-print">
      {row("Cashier", r.cashier)}{row("Opened", dt(r.openedAt))}{r.closedAt && row("Closed", dt(r.closedAt))}{row("Bills", `${r.bills}${r.firstBill ? ` (${r.firstBill} to ${r.lastBill})` : ""}`)}{row("Bill total", inr(r.billTotal, 2))}{row("Discounts", inr(r.discount, 2))}{row("CGST", inr(r.cgst, 2))}{row("SGST", inr(r.sgst, 2))}
      <div className="t-caption mt-3">COLLECTIONS BY MODE</div>{r.byMode.map((m: any) => row(`${m.mode} (${m.n})`, inr(m.amount, 2)))}{r.pendingUpi > 0 && row("UPI waiting for confirmation", inr(r.pendingUpi, 2))}{row("Refunds", inr(r.refunds, 2))}{row("Voided bills", `${r.voids.n} (${inr(r.voids.v, 2)})`)}
      <div className="t-caption mt-3">CASH DRAWER</div>{row("Opening float", inr(r.cash.float, 2))}{row("Cash sales", inr(r.cash.cashSales, 2))}{row("Cash in", inr(r.cash.cashIn, 2))}{r.cash.riderSettle > 0 && row("Rider cash settled", inr(r.cash.riderSettle, 2))}{row("Cash out", inr(r.cash.cashOut, 2))}{row("Drops to safe", inr(r.cash.drops, 2))}{row("Cash refunds", inr(r.cash.cashRefunds, 2))}{row("Expected cash", inr(r.cash.expected, 2))}
      {r.counted != null && <>{row("Counted", inr(r.counted, 2))}{row("Difference", inr(r.diff, 2))}{r.diffReason && row("Reason", r.diffReason)}</>}
    </div>
    <div className="flex justify-end gap-2 mt-4"><button className="btn" onClick={() => window.print()}><Printer size={15} />Print</button><button className="btn btn-primary" onClick={onClose}>Done</button></div>
  </Modal>;
}

function DayEnd({ branchId }: { branchId: string }) {
  const [date, setDate] = useState(new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10));
  const st = useLoad<any>("shift.dayStatus", { branchId, date }, [branchId, date]); const { run, busy } = useAct();
  return <section className="card p-5 max-w-xl"><h2 className="t-h3 mb-1">Day end</h2><p className="t-small mb-4">Closing the day needs every shift closed. A summary is queued for the owners.</p>
    <input className="field !w-auto mb-4" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Business date" />
    {st.data ? <p className="mb-3 text-[13px]"><Pill tone="success">Day closed</Pill> for {dd(st.data.business_date)}</p> : <Busy busy={busy} onClick={() => run(async () => { await rpc("shift.dayEnd", { branchId, date }); st.reload(); }, "Day closed. Owners will receive the summary.")}>Close the day</Busy>}</section>;
}
