"use client";
// Thermal bill: one renderer draws the bill to a canvas at the paper width (58 mm = 384 dots, 80 mm = 576 dots).
// The same canvas is shown on screen, printed from the browser, or sent to the printer as ESC/POS raster, so Tamil
// text prints correctly on printers that have no Tamil font. Bill content follows BR-POS-02..05 and the FSSAI and GST rules.
import QRCode from "qrcode";

export type ReceiptData = {
  order: any; items: any[]; payments: any[];
  branch: { name: string; address: string; gstin: string | null; fssai_no: string | null; tax_regime: string };
  header?: string | null; footer?: string | null; billLangs?: string; upiVpa?: string | null; brand?: string;
  kind?: "bill" | "kot" | "duplicate";
};
type Op = { t: "text"; s: string; size?: number; bold?: boolean; align?: "left" | "center" | "right"; ta?: boolean }
  | { t: "row"; l: string; r: string; bold?: boolean; size?: number; ta?: boolean }
  | { t: "rule"; dashed?: boolean } | { t: "gap"; h: number } | { t: "qr"; data: string; size: number };

const money = (n: number) => Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const fmtDt = (v: any) => new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });

export function receiptOps(d: ReceiptData): Op[] {
  const o = d.order, b = d.branch; const ops: Op[] = []; const ta = (d.billLangs ?? "en").includes("ta");
  const composition = b.tax_regime === "composition" || o.bill_type === "bill_of_supply";
  const dup = d.kind === "duplicate";
  ops.push({ t: "text", s: (d.brand ?? "").toUpperCase(), size: 26, bold: true, align: "center" });
  if (d.header) ops.push({ t: "text", s: d.header, size: 17, align: "center", ta: true });
  ops.push({ t: "text", s: b.name, size: 19, bold: true, align: "center" });
  for (const ln of String(b.address ?? "").split(/,\s*/).reduce<string[]>((a, p) => { const l = a[a.length - 1]; if (l && (l + ", " + p).length < 34) a[a.length - 1] = l + ", " + p; else a.push(p); return a; }, [])) ops.push({ t: "text", s: ln, size: 16, align: "center" });
  if (b.gstin && !composition) ops.push({ t: "text", s: `GSTIN ${b.gstin}`, size: 17, bold: true, align: "center" });
  if (composition && b.gstin) ops.push({ t: "text", s: `GSTIN ${b.gstin}`, size: 17, align: "center" });
  if (b.fssai_no) ops.push({ t: "text", s: `FSSAI Lic. No. ${b.fssai_no}`, size: 17, align: "center" });
  ops.push({ t: "gap", h: 6 }, { t: "rule", dashed: true });
  ops.push({ t: "text", s: d.kind === "kot" ? "KITCHEN ORDER TICKET" : composition ? "BILL OF SUPPLY" : "TAX INVOICE", size: 20, bold: true, align: "center" });
  if (dup) ops.push({ t: "text", s: "DUPLICATE COPY", size: 17, bold: true, align: "center" });
  ops.push({ t: "rule", dashed: true });
  ops.push({ t: "row", l: `Bill ${o.bill_no ?? "(not billed)"}`, r: o.token_no ? `Token ${o.token_no}` : "", bold: true });
  ops.push({ t: "row", l: fmtDt(o.billed_at ?? o.created_at), r: o.table_name ? `Table ${o.table_name}` : String(o.channel ?? "").replace(/_/g, " ") });
  if (o.cashier_name) ops.push({ t: "row", l: `Cashier ${o.cashier_name}`, r: o.counter_name ?? "" });
  if (o.customer_name || o.customer_phone) ops.push({ t: "row", l: `${o.customer_name ?? "Guest"}`, r: o.customer_phone ? "xxxxxx" + String(o.customer_phone).slice(-4) : "" });
  ops.push({ t: "rule" });
  ops.push({ t: "row", l: "Item", r: "Qty   Rate   Amount", bold: true, size: 16 });
  ops.push({ t: "rule" });
  const live = d.items.filter((i) => !i.cancelled);
  for (const i of live) {
    ops.push({ t: "text", s: i.name + (i.variant ? ` (${i.variant})` : ""), size: 18, bold: true });
    if (ta && i.name_ta) ops.push({ t: "text", s: i.name_ta, size: 16, ta: true });
    if (d.kind === "kot") { ops.push({ t: "row", l: i.notes ? `Note: ${i.notes}` : "", r: `x ${Number(i.qty)}`, bold: true, size: 20 }); continue; }
    ops.push({ t: "row", l: `HSN/SAC ${i.sac ?? "9963"}`, r: `${Number(i.qty)} x ${money(i.rate)}   ${money(i.qty * i.rate)}`, size: 16 });
    if (i.notes) ops.push({ t: "text", s: `  ${i.notes}`, size: 15 });
  }
  if (d.kind === "kot") return ops;
  ops.push({ t: "rule" });
  ops.push({ t: "row", l: "Sub total", r: money(o.subtotal) });
  if (o.discount > 0) ops.push({ t: "row", l: `Discount${o.discount_pct ? ` (${Number(o.discount_pct)}%)` : ""}`, r: "-" + money(o.discount) });
  if (o.points_value > 0) ops.push({ t: "row", l: "Points redeemed", r: "-" + money(o.points_value) });
  if (o.packing > 0) ops.push({ t: "row", l: "Packing charge", r: money(o.packing) });
  if (o.service_charge > 0) ops.push({ t: "row", l: "Service charge", r: money(o.service_charge) });
  if (o.delivery_charge > 0) ops.push({ t: "row", l: "Delivery charge", r: money(o.delivery_charge) });
  if (!composition) {
    ops.push({ t: "row", l: "Taxable value", r: money(o.taxable) });
    if (o.platform_tax > 0) ops.push({ t: "row", l: "GST collected by platform", r: money(o.platform_tax), size: 16 });
    else {
      const rate = r2(((o.cgst + o.sgst) / Math.max(o.taxable, 1)) * 100); const half = r2(rate / 2);
      ops.push({ t: "row", l: `CGST @ ${half}%`, r: money(o.cgst) }, { t: "row", l: `SGST @ ${half}%`, r: money(o.sgst) });
    }
  }
  if (Math.abs(o.round_off) > 0.004) ops.push({ t: "row", l: "Round off", r: (o.round_off > 0 ? "" : "-") + money(Math.abs(o.round_off)) });
  ops.push({ t: "rule" });
  ops.push({ t: "row", l: "TOTAL", r: "Rs " + money(o.total), bold: true, size: 24 });
  ops.push({ t: "rule" });
  for (const p of d.payments.filter((x) => x.status === "confirmed")) ops.push({ t: "row", l: `Paid by ${p.mode}`, r: money(p.amount), size: 17 });
  const tend = d.payments.find((x) => x.mode === "cash" && x.tendered > x.amount);
  if (tend) ops.push({ t: "row", l: "Cash given / change", r: `${money(tend.tendered)} / ${money(tend.tendered - tend.amount)}`, size: 16 });
  if (composition) ops.push({ t: "text", s: "Composition taxable person, not eligible to collect tax on supplies.", size: 14, align: "center" });
  ops.push({ t: "text", s: "Restaurant service, SAC 9963", size: 14, align: "center" });
  if (d.upiVpa && o.status !== "paid" && o.total > 0) ops.push({ t: "gap", h: 6 }, { t: "qr", data: `upi://pay?pa=${d.upiVpa}&pn=${encodeURIComponent(d.brand ?? "Restaurant")}&am=${o.total.toFixed(2)}&cu=INR&tn=${encodeURIComponent(o.bill_no ?? "Bill")}`, size: 170 }, { t: "text", s: "Scan to pay with any UPI app", size: 14, align: "center" });
  else if (o.bill_no) ops.push({ t: "gap", h: 4 }, { t: "qr", data: `${b.gstin ?? ""}|${o.bill_no}|${o.total.toFixed(2)}|${new Date(o.billed_at ?? o.created_at).toISOString().slice(0, 10)}`, size: 130 });
  ops.push({ t: "gap", h: 4 });
  if (d.footer) ops.push({ t: "text", s: d.footer, size: 16, align: "center", ta: true });
  ops.push({ t: "gap", h: 24 });
  return ops;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/); const out: string[] = []; let line = "";
  for (const w of words) { const t = line ? line + " " + w : w; if (ctx.measureText(t).width <= max || !line) line = t; else { out.push(line); line = w; } }
  if (line) out.push(line); return out;
}

export async function drawReceipt(d: ReceiptData, dots: 384 | 576): Promise<HTMLCanvasElement> {
  const ops = receiptOps(d); const pad = 8; const W = dots; const max = W - pad * 2;
  const font = (px: number, bold?: boolean, ta?: boolean) => `${bold ? "700" : "500"} ${px}px ${ta ? "'Noto Sans Tamil'," : ""}'Plus Jakarta Sans', system-ui, sans-serif`;
  const scale = dots === 384 ? 0.82 : 1;
  const qrs = new Map<number, HTMLImageElement>();
  for (let i = 0; i < ops.length; i++) { const op = ops[i]; if (op.t === "qr") { const url = await QRCode.toDataURL(op.data, { margin: 0, width: Math.round(op.size * scale) * 2, errorCorrectionLevel: "M" }); const img = new Image(); await new Promise<void>((res) => { img.onload = () => res(); img.src = url; }); qrs.set(i, img); } }
  const measure = document.createElement("canvas").getContext("2d")!;
  const heightOf = (op: Op): number => {
    if (op.t === "gap") return op.h; if (op.t === "rule") return 10; if (op.t === "qr") return Math.round(op.size * scale) + 8;
    const px = Math.round((op.size ?? 18) * scale); measure.font = font(px, (op as any).bold, (op as any).ta);
    if (op.t === "text") return wrap(measure, op.s, max).length * (px + 6);
    return px + 8;
  };
  const H = ops.reduce((h, op) => h + heightOf(op), 12);
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H); ctx.fillStyle = "#000"; ctx.textBaseline = "top";
  let y = 6;
  ops.forEach((op, idx) => {
    if (op.t === "gap") { y += op.h; return; }
    if (op.t === "rule") { ctx.fillRect(pad, y + 4, max, 1.5); if (op.dashed) { ctx.fillStyle = "#fff"; for (let x = pad; x < pad + max; x += 12) ctx.fillRect(x + 6, y + 3, 6, 4); ctx.fillStyle = "#000"; } y += 10; return; }
    if (op.t === "qr") { const s = Math.round(op.size * scale); ctx.drawImage(qrs.get(idx)!, Math.round((W - s) / 2), y, s, s); y += s + 8; return; }
    const px = Math.round((op.size ?? 18) * scale); ctx.font = font(px, (op as any).bold, (op as any).ta);
    if (op.t === "text") { for (const ln of wrap(ctx, op.s, max)) { const w = ctx.measureText(ln).width; ctx.fillText(ln, op.align === "center" ? (W - w) / 2 : op.align === "right" ? W - pad - w : pad, y); y += px + 6; } return; }
    const rw = ctx.measureText(op.r).width; let l = op.l; while (ctx.measureText(l).width > max - rw - 10 && l.length > 3) l = l.slice(0, -1);
    ctx.fillText(l, pad, y); ctx.fillText(op.r, W - pad - rw, y); y += px + 8;
  });
  return cv;
}

/** 1-bit raster (GS v 0) with a cut command. Works on any ESC/POS printer, Tamil included. */
export function toEscPos(cv: HTMLCanvasElement): Uint8Array {
  const w = cv.width, h = cv.height, bytes = Math.ceil(w / 8); const img = cv.getContext("2d")!.getImageData(0, 0, w, h).data;
  const out: number[] = [0x1b, 0x40];
  const stripe = 240;
  for (let y0 = 0; y0 < h; y0 += stripe) {
    const hh = Math.min(stripe, h - y0);
    out.push(0x1d, 0x76, 0x30, 0, bytes & 255, bytes >> 8, hh & 255, hh >> 8);
    for (let y = y0; y < y0 + hh; y++) for (let xb = 0; xb < bytes; xb++) { let b = 0; for (let k = 0; k < 8; k++) { const x = xb * 8 + k; const i = (y * w + x) * 4; const dark = x < w && img[i] * 0.3 + img[i + 1] * 0.59 + img[i + 2] * 0.11 < 140; if (dark) b |= 0x80 >> k; } out.push(b); }
  }
  out.push(0x1b, 0x64, 3, 0x1d, 0x56, 0x42, 0);
  return Uint8Array.from(out);
}
export const openDrawer = () => Uint8Array.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);

let port: any = null;
/** Send bytes to a thermal printer over Web Serial (USB or Bluetooth serial). Returns false if unsupported or declined. */
export async function sendToPrinter(bytes: Uint8Array): Promise<boolean> {
  const nav: any = navigator; if (!nav.serial) return false;
  try {
    if (!port) { const ports = await nav.serial.getPorts(); port = ports[0] ?? (await nav.serial.requestPort()); await port.open({ baudRate: 9600 }); }
    const wr = port.writable.getWriter(); for (let i = 0; i < bytes.length; i += 2048) await wr.write(bytes.slice(i, i + 2048)); wr.releaseLock(); return true;
  } catch { port = null; return false; }
}
/** Browser print at the exact paper width. Used when no direct printer is connected. */
export function printCanvas(cv: HTMLCanvasElement, mm: 58 | 80) {
  const w = window.open("", "_blank", "width=420,height=700"); if (!w) return false;
  w.document.write(`<html><head><title>Bill</title><style>@page{size:${mm}mm auto;margin:0}html,body{margin:0}img{width:${mm}mm;display:block}</style></head><body><img src="${cv.toDataURL("image/png")}" onload="setTimeout(()=>{print();close()},200)"/></body></html>`);
  w.document.close(); return true;
}
