"use client";
import { inr, dt, useLoad } from "@/lib/api";
import { Loading, Modal, Pill, Status } from "@/components/kit";

/** Read-only bill view for reports and drill-downs. Changes to an order happen on the Orders page. */
export default function OrderDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const d = useLoad<any>("order.get", { orderId: id }, [id]);
  if (!d.data) return <Modal title="Bill" onClose={onClose}><Loading error={d.error} retry={d.reload} /></Modal>;
  const { order: o, items, payments, events } = d.data;
  return (
    <Modal title={o.bill_no ? `Bill ${o.bill_no}` : o.token_no ? `Token ${o.token_no}` : "Order"} onClose={onClose} wide>
      <div className="flex flex-wrap items-center gap-2 mb-3"><Status v={o.status} /><Pill tone="info">{String(o.channel).replace(/_/g, " ")}</Pill>{o.table_name && <Pill tone="info">Table {o.table_name}</Pill>}<span className="t-small">{o.branch_name} · {dt(o.created_at)}{o.cashier_name ? ` · ${o.cashier_name}` : ""}</span></div>
      <div className="grid gap-4 md:grid-cols-[1.3fr_1fr]">
        <div>
          <table className="tbl"><thead><tr><th>Item</th><th className="!text-right">Qty</th><th className="!text-right">Rate</th></tr></thead><tbody>
            {items.map((i: any) => <tr key={i.id} className={i.cancelled ? "opacity-50 line-through" : ""}><td className="font-bold">{i.name}{i.notes && <div className="t-small font-normal">{i.notes}</div>}</td><td className="text-right num">{i.qty}</td><td className="text-right num">{inr(i.rate, 2)}</td></tr>)}</tbody></table>
          <div className="mt-3 grid gap-1 text-[13px]">
            <Row k="Taxable value" v={inr(o.taxable, 2)} />{o.discount > 0 && <Row k="Discount" v={`- ${inr(o.discount, 2)}`} />}
            {o.cgst > 0 && <><Row k="CGST" v={inr(o.cgst, 2)} /><Row k="SGST" v={inr(o.sgst, 2)} /></>}{o.round_off !== 0 && <Row k="Round off" v={inr(o.round_off, 2)} />}
            <div className="flex justify-between font-extrabold text-[16px] pt-2 border-t border-line"><span>Total</span><span className="num">{inr(o.total, 2)}</span></div></div></div>
        <div>
          <h3 className="t-h3 mb-2">Payments</h3>{payments.length ? payments.map((p: any) => <div key={p.id} className="flex items-center gap-2 text-[13px] py-1"><span className="flex-1 capitalize">{p.mode}{p.utr ? ` · ${p.utr}` : ""}</span><Status v={p.status} /><span className="num">{inr(p.amount, 2)}</span></div>) : <p className="t-small">No payment recorded.</p>}
          <h3 className="t-h3 mt-4 mb-2">Timeline</h3>{events.map((e: any) => <div key={e.id} className="text-[13px] py-1"><b className="capitalize">{String(e.to_status).replace(/_/g, " ")}</b> <span className="t-small">{dt(e.at)}{e.by_name ? ` · ${e.by_name}` : ""}{e.note ? ` · ${e.note}` : ""}</span></div>)}</div>
      </div>
    </Modal>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between"><span className="t-small">{k}</span><span className="num">{v}</span></div>;
