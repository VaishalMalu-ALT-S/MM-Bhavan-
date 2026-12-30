"use client";
import { useState } from "react";
import { Download, Lock, LockOpen } from "lucide-react";
import { inr, rpc, useLoad, dt, dd, todayIst } from "@/lib/api";
import { Confirm, DataTable, FormDialog, Loading, Pill, Seg, Stat, Status, useApp, useAct } from "@/components/kit";
import { PageHeader } from "@/components/ui";

const CATS = ["Rent", "Electricity", "Gas", "Salaries", "Repairs", "Cleaning", "Marketing", "Licences", "Transport", "Other"];

export default function Finance() {
  const { branchId, can, toast, guarded } = useApp();
  const [tab, setTab] = useState<"daily" | "expenses" | "payables" | "gst" | "pnl" | "royalty" | "close">("daily");
  const [month, setMonth] = useState(todayIst().slice(0, 7)); const [date, setDate] = useState(todayIst());
  const daily = useLoad<any>(tab === "daily" ? "finance.daily" : null, { date, branchId }, [tab, date, branchId]);
  const exps = useLoad<any[]>(tab === "expenses" ? "finance.expenses" : null, { month, branchId }, [tab, month, branchId]);
  const pay = useLoad<any[]>(tab === "payables" ? "finance.payables" : null, {}, [tab]);
  const gst = useLoad<any>(tab === "gst" ? "finance.gst" : null, { month, branchId }, [tab, month, branchId]);
  const pnl = useLoad<any[]>(tab === "pnl" ? "finance.pnl" : null, { month }, [tab, month]);
  const roy = useLoad<any[]>(tab === "royalty" ? "finance.royalty" : null, { month }, [tab, month]);
  const ms = useLoad<any>(tab === "close" || tab === "expenses" ? "finance.monthStatus" : null, { month }, [tab, month]);
  const [dlg, setDlg] = useState<any>(null); const { run } = useAct(); const E = can("finance", "E"), F = can("finance", "F");
  const MonthPick = <div className="mb-4 flex items-end gap-3"><div><label className="lbl" htmlFor="m">Month</label><input id="m" className="field !w-auto" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} max={todayIst().slice(0, 7)} /></div></div>;
  return (
    <>
      <PageHeader title="Finance" sub="Every figure traces to a bill, receipt or invoice. A closed month cannot be changed." actions={E && <button className="btn btn-primary" onClick={() => setDlg({ k: "expense" })}>Add expense</button>} />
      <Seg value={tab} onChange={setTab} options={[{ id: "daily", label: "Daily summary" }, { id: "expenses", label: "Expenses" }, { id: "payables", label: "Supplier payables" }, { id: "gst", label: "GST" }, { id: "pnl", label: "Branch P and L" }, { id: "royalty", label: "Franchise royalty" }, { id: "close", label: "Month close and exports" }]} />

      {tab === "daily" && <>
        <div className="mb-4"><label className="lbl" htmlFor="d">Date</label><input id="d" className="field !w-auto" type="date" value={date} max={todayIst()} onChange={(e) => setDate(e.target.value)} /></div>
        {daily.data ? <div className="grid gap-5 lg:grid-cols-2">
          <section><h2 className="t-h3 mb-2">Sales by channel</h2><DataTable rows={daily.data.byChannel} empty="No sales on this day." cols={[{ key: "channel", label: "Channel", render: (r: any) => String(r.channel).replace(/_/g, " ") }, { key: "bills", label: "Bills", right: true }, { key: "net", label: "Net sales", right: true, render: (r: any) => inr(r.net, 2) }, { key: "total", label: "With GST", right: true, render: (r: any) => inr(r.total, 2) }]} /></section>
          <section><h2 className="t-h3 mb-2">Collections by mode</h2><DataTable rows={daily.data.byMode} empty="No collections." cols={[{ key: "mode", label: "Mode" }, { key: "amount", label: "Amount", right: true, render: (r: any) => inr(r.amount, 2) }]} /></section></div> : <Loading error={daily.error} />}</>}

      {tab === "expenses" && <>{MonthPick}{ms.data?.locked && <p className="t-small mb-3"><Pill tone="warning">This month is closed</Pill> New expenses for it are refused.</p>}
        {exps.data ? <><div className="flex gap-3 mb-4"><Stat label="TOTAL" value={inr(exps.data.reduce((t, r) => t + r.amount, 0), 2)} sub={`${exps.data.length} entries`} /></div>
          <DataTable rows={exps.data} empty="No expenses this month." cols={[{ key: "spent_on", label: "Date", render: (r: any) => dd(r.spent_on) }, { key: "branch", label: "Branch" }, { key: "category", label: "Category" }, { key: "doc_ref", label: "Bill or receipt" }, { key: "note", label: "Note" }, { key: "amount", label: "Amount", right: true, render: (r: any) => inr(r.amount, 2) }]} actions={E && !ms.data?.locked ? [{ label: "Cancel entry", danger: true, onClick: (r: any) => setDlg({ k: "voidExp", e: r }) }] : undefined} /></> : <Loading error={exps.error} />}</>}

      {tab === "payables" && (pay.data ? <DataTable rows={pay.data} empty="No approved invoices waiting for payment." cols={[{ key: "vendor", label: "Vendor" }, { key: "inv_no", label: "Invoice" }, { key: "due_date", label: "Due", render: (r: any) => <>{dd(r.due_date)} {r.overdue && <Pill tone="danger">Overdue</Pill>}</> }, { key: "amount", label: "Amount", right: true, render: (r: any) => inr(r.amount, 2) },
        { key: "x", label: "", render: (r: any) => (E ? <button className="btn btn-primary !py-1" onClick={() => setDlg({ k: "pay", i: r })}>Mark paid</button> : null) }]} /> : <Loading error={pay.error} />)}

      {tab === "gst" && <>{MonthPick}{gst.data ? <div className="grid gap-5">
        <div className="flex flex-wrap gap-3"><Stat label="TAXABLE VALUE" value={inr(gst.data.totals.taxable)} /><Stat label="CGST" value={inr(gst.data.totals.cgst, 2)} /><Stat label="SGST" value={inr(gst.data.totals.sgst, 2)} /><Stat label="BILLS" value={String(gst.data.bills)} /></div>
        <section><h2 className="t-h3 mb-2">Direct sales (B2C)</h2><DataTable rows={[gst.data.b2cDirect]} cols={[{ key: "bills", label: "Bills", right: true }, { key: "taxable", label: "Taxable", right: true, render: (r: any) => inr(r.taxable, 2) }, { key: "cgst", label: "CGST", right: true, render: (r: any) => inr(r.cgst, 2) }, { key: "sgst", label: "SGST", right: true, render: (r: any) => inr(r.sgst, 2) }, { key: "total", label: "Total", right: true, render: (r: any) => inr(r.total, 2) }]} /></section>
        <section><h2 className="t-h3 mb-2">Swiggy and Zomato</h2><p className="t-small mb-2">{gst.data.aggregator.note}</p><DataTable rows={[gst.data.aggregator]} cols={[{ key: "bills", label: "Bills", right: true }, { key: "turnover", label: "Turnover", right: true, render: (r: any) => inr(r.turnover, 2) }, { key: "taxCollectedByPlatform", label: "Tax collected by platform", right: true, render: (r: any) => inr(r.taxCollectedByPlatform, 2) }]} /></section>
        <section><h2 className="t-h3 mb-2">By tax rate</h2><DataTable rows={gst.data.byRate} empty="No taxable sales." cols={[{ key: "tax_rate", label: "Rate", render: (r: any) => `${r.tax_rate}%` }, { key: "bills", label: "Bills", right: true }, { key: "value", label: "Value", right: true, render: (r: any) => inr(r.value, 2) }]} /></section>
        <section><h2 className="t-h3 mb-2">Business invoices (royalty, dispatch)</h2><DataTable rows={gst.data.b2b} empty="None this month." cols={[{ key: "no", label: "Invoice" }, { key: "buyer_name", label: "Buyer" }, { key: "buyer_gstin", label: "GSTIN" }, { key: "taxable", label: "Taxable", right: true, render: (r: any) => inr(r.taxable, 2) }, { key: "cgst", label: "CGST", right: true, render: (r: any) => inr(r.cgst, 2) }, { key: "sgst", label: "SGST", right: true, render: (r: any) => inr(r.sgst, 2) }, { key: "irn", label: "IRN", render: (r: any) => r.irn ?? "Not generated" }]} /></section>
        <p className="t-small">E-invoice: {gst.data.eInvoice.status}</p></div> : <Loading error={gst.error} />}</>}

      {tab === "pnl" && <>{MonthPick}{pnl.data ? <DataTable rows={pnl.data} empty="No branches." cols={[{ key: "name", label: "Branch" }, { key: "net_sales", label: "Net sales", right: true, render: (r: any) => inr(r.net_sales) }, { key: "cogs", label: "Food cost", right: true, render: (r: any) => inr(r.cogs) }, { key: "foodCostPct", label: "Food cost %", right: true, render: (r: any) => `${r.foodCostPct}%` }, { key: "grossProfit", label: "Gross profit", right: true, render: (r: any) => inr(r.grossProfit) }, { key: "expenses", label: "Expenses", right: true, render: (r: any) => inr(r.expenses) }, { key: "profit", label: "Profit", right: true, render: (r: any) => <b style={{ color: r.profit < 0 ? "var(--danger)" : "var(--success)" }}>{inr(r.profit)}</b> }]} /> : <Loading error={pnl.error} />}</>}

      {tab === "royalty" && <>{MonthPick}{E && <button className="btn mb-4" onClick={() => run(async () => { const r = await rpc("finance.generateRoyalty", { month }); await roy.reload(); }, "Royalty statements generated for the month")}>Generate statements for {month}</button>}
        {roy.data ? <DataTable rows={roy.data} empty="No statements. Generate them after the month ends." cols={[{ key: "franchise", label: "Franchise" }, { key: "branch", label: "Branch", render: (r: any) => r.branch ?? "All outlets" }, { key: "net_sales", label: "Net sales", right: true, render: (r: any) => inr(r.net_sales) }, { key: "royalty", label: "Royalty", right: true, render: (r: any) => <>{inr(r.royalty, 2)}{r.minimum_applied && <Pill tone="warning">Minimum applied</Pill>}</> }, { key: "marketing", label: "Marketing", right: true, render: (r: any) => inr(r.marketing, 2) }, { key: "software_fee", label: "Software", right: true, render: (r: any) => inr(r.software_fee, 2) }, { key: "total", label: "Total", right: true, render: (r: any) => <b>{inr(r.total, 2)}</b> }, { key: "paid", label: "Paid", right: true, render: (r: any) => inr(r.paid, 2) }, { key: "status", label: "Status", render: (r: any) => <><Status v={r.status} />{r.invoice_no && <div className="t-small">{r.invoice_no}</div>}</> },
          { key: "x", label: "", render: (r: any) => (r.status === "draft" && F ? <button className="btn btn-primary !py-1" onClick={() => run(async () => { await rpc("finance.approveRoyalty", { id: r.id }); await roy.reload(); }, "Approved. Tax invoice raised.")}>Approve</button> : ["approved", "invoiced"].includes(r.status) && E ? <button className="btn !py-1" onClick={() => setDlg({ k: "royaltyPay", r })}>Record payment</button> : null) }]} /> : <Loading error={roy.error} />}</>}

      {tab === "close" && <>{MonthPick}
        <div className="grid gap-4 md:grid-cols-2">
          <section className="card p-5"><h2 className="t-h2 mb-2">Month close</h2>{ms.data ? <>
            <p className="mb-3">{month} is <b>{ms.data.locked ? "closed" : "open"}</b>.{ms.data.locked && ms.data.locked_at && <span className="t-small"> Closed {dt(ms.data.locked_at)}.</span>}</p>
            {F && (ms.data.locked ? <button className="btn" onClick={() => setDlg({ k: "reopen" })}><LockOpen size={15} />Reopen with a reason</button> : <button className="btn btn-primary" onClick={() => setDlg({ k: "close" })}><Lock size={15} />Close the month</button>)}
            {!F && <p className="t-small">Closing needs finance approval rights.</p>}</> : <Loading />}</section>
          <section className="card p-5"><h2 className="t-h2 mb-2">Accounting export</h2><p className="t-small mb-3">Day wise sales with CGST, SGST and round off for {month}.</p>
            <div className="flex flex-wrap gap-2"><a className="btn" href={`/api/export/accounts?format=tally&month=${month}${branchId ? `&branchId=${branchId}` : ""}`} download><Download size={15} />Tally XML</a><a className="btn" href={`/api/export/accounts?format=zoho&month=${month}${branchId ? `&branchId=${branchId}` : ""}`} download><Download size={15} />Zoho Books CSV</a></div>
            <p className="t-small mt-3">Import into a test company first to confirm the ledger names match yours.</p></section></div></>}

      {dlg?.k === "voidExp" && <FormDialog title="Cancel this expense" submit="Cancel expense" initial={{}} onClose={() => setDlg(null)} fields={[{ key: "reason", label: `Why is ${dlg.e.category} ${inr(dlg.e.amount, 2)} being cancelled?`, required: true, hint: "It stays in the audit log. It will not count in totals." }]} onSubmit={async (v) => { await rpc("finance.voidExpense", { id: dlg.e.id, reason: v.reason }); exps.reload(); toast("Expense cancelled"); }} />}
      {dlg?.k === "expense" && <FormDialog title="Add expense" initial={{ spentOn: todayIst(), branchId }} onClose={() => setDlg(null)} fields={[{ key: "category", label: "Category", type: "select", required: true, options: CATS.map((c) => ({ v: c, l: c })), half: true }, { key: "amount", label: "Amount", type: "number", min: 0.01, required: true, half: true }, { key: "spentOn", label: "Date", type: "date", required: true, half: true }, { key: "docRef", label: "Bill or receipt number", required: true, half: true, hint: "Required. Every expense traces to a document." }, { key: "note", label: "Note" }]} onSubmit={async (v) => { await rpc("finance.addExpense", { ...v, branchId }); exps.reload(); toast("Expense recorded"); }} />}
      {dlg?.k === "pay" && <Confirm title={`Mark ${dlg.i.inv_no} paid`} text={`${dlg.i.vendor} will be shown as paid ${inr(dlg.i.amount, 2)}. Record the actual bank transfer separately in your books.`} ok="Mark paid" onClose={() => setDlg(null)} onYes={async () => { await rpc("finance.paySupplier", { invoiceId: dlg.i.id }); pay.reload(); toast("Marked paid"); }} />}
      {dlg?.k === "royaltyPay" && <FormDialog title="Record royalty payment" initial={{ amount: Math.round((dlg.r.total - dlg.r.paid) * 100) / 100 }} onClose={() => setDlg(null)} fields={[{ key: "amount", label: "Amount received", type: "number", min: 0.01, max: dlg.r.total - dlg.r.paid, step: 0.01, required: true, hint: `Balance ${inr(dlg.r.total - dlg.r.paid, 2)}` }]} onSubmit={async (v) => { await rpc("finance.royaltyPayment", { id: dlg.r.id, amount: v.amount }); roy.reload(); toast("Payment recorded"); }} />}
      {dlg?.k === "close" && <Confirm title={`Close ${month}`} text="Sales, expenses and invoices dated in this month can no longer be added or changed. Head office can reopen it with a reason, and that is logged." ok="Close month" danger onClose={() => setDlg(null)} onYes={async () => { await rpc("finance.closeMonth", { month }); ms.reload(); toast("Month closed"); }} />}
      {dlg?.k === "reopen" && <FormDialog title={`Reopen ${month}`} submit="Reopen" onClose={() => setDlg(null)} fields={[{ key: "reason", label: "Reason", required: true }]} onSubmit={async (v) => { await rpc("finance.reopenMonth", { month, reason: v.reason }); ms.reload(); toast("Month reopened and logged"); }} />}
    </>
  );
}
